---
title: CronJob Dead-Man's-Switch Alerts
summary: PrometheusRule alerts that page on silent CronJob failure (staleness, failed runs, deletion, forgotten suspend) and the Alertmanager route that lets the warning-severity family reach Discord/Telegram.
status: active
owner: homelab
last_reviewed: 2026-12-03
---

# CronJob Dead-Man's-Switch Alerts

Silent CronJob failure must page through the existing Alertmanager -> Discord/Telegram
path. This is implemented as one PrometheusRule plus one AlertmanagerConfig route; no new
services and no new secrets.

## GitOps Objects

- PrometheusRule: `infrastructure/monitoring/prometheusrule-cronjob-deadman.yaml` (name `cronjob-deadman`, namespace `monitoring`, label `release: kube-prometheus-stack`)
- AlertmanagerConfig route: `infrastructure/monitoring/alertmanagerconfig-homelab.yaml`
- Wired in: `infrastructure/monitoring/kustomization.yaml`

## Monitored CronJobs

| CronJob | Namespace | Schedule (Asia/Singapore) | Staleness threshold |
|---|---|---|---|
| `resource-advisor-report` | `monitoring` | `30 2 * * *` (daily) | 30h (108000s) |
| `resource-advisor-apply-pr` | `monitoring` | `30 3 * * 1` (weekly Mon) | 8d (691200s) |
| `truenas-management-plane-refresh` | `democratic-csi` | `40 4 * * 1,4` (Mon and Thu) | 5d (432000s) |
| `power-cost-ledger` | `default` | `15 0 1 * 1` (Mondays + month-start) | 8d (691200s) |
| `tracearr-timescaledb-health` | `default` | `23 * * * *` (hourly) | 3h since last schedule (10800s) |

All five use `concurrencyPolicy: Forbid`, `ttlSecondsAfterFinished: 21600` (6h), and
small job history limits. The ledger falls back to its creation time before its
first scheduled success, so an uninitialized job cannot silently avoid staleness.
Its eight-day alert leaves time to collect before Prometheus's 14-day/8GB retention
expires. See [monthly cost collection](./power-estimation-dashboard.md#durable-monthly-homelab-totals).

## Alert Families

The rule group `homelab-cronjob-deadman.rules` (interval `2m`) defines four shared alert families plus one check-specific alert.
All alerts carry `severity: warning` and both `summary` and `description` annotations.

### HomelabCronJobStale

One rule per CronJob (same `alertname`, per-job threshold). Fires when the time since
`kube_cronjob_status_last_successful_time` exceeds the threshold, with a `for: 15m` buffer.

| CronJob | Threshold | Rationale vs schedule |
|---|---|---|
| `resource-advisor-report` | 30h | Daily schedule; 30h is just over one missed run plus margin. |
| `resource-advisor-apply-pr` | 8d | Weekly schedule; 8d is just over one missed week. |
| `truenas-management-plane-refresh` | 5d | Longest gap is Thursday to Monday (4d); 5d pages about a day after one missed run. The [restart cadence](./truenas-networking-and-csi.md#middlewared-memory-and-restart-cadence) keeps NAS memory headroom above its alert. |
| `power-cost-ledger` | 8d | Weekly plus month-start schedule; leaves recovery time before metrics retention expires. |
| `tracearr-timescaledb-health` | 3h | Hourly schedule. Keyed on `kube_cronjob_status_last_schedule_time`, so it pages only when the check stops running; a failing check pages through its own alert. |

Expression shape (per job):

```
(
  time()
  - max by (namespace, cronjob) (
      kube_cronjob_status_last_successful_time{namespace="<ns>", cronjob="<name>"}
    )
) > <threshold-seconds>
unless on (namespace, cronjob)
  (kube_cronjob_spec_suspend{namespace="<ns>", cronjob="<name>"} == 1)
```

The `unless ... suspend == 1` clause excludes intentionally suspended jobs from staleness
(see SuspendedTooLong below for the backstop).

### HomelabCronJobRunFailed

Single rule. Fires when any tracked Job has `kube_job_status_failed > 0`, `for: 5m`.

```
max by (namespace, job_name) (
  kube_job_status_failed{
    namespace=~"monitoring|democratic-csi|default",
    job_name=~"(resource-advisor-report|resource-advisor-apply-pr|truenas-management-plane-refresh|power-cost-ledger)-[0-9]+"
  }
) > 0
```

The `-[0-9]+` job_name suffix matches Kubernetes CronJob-created scheduled runs
(`resource-advisor-report-29725590`) while excluding controlpanel/manual/test Jobs such as
`<cronjob>-manual-<suffix>`. Manual runs are intentionally not paged; the operational contract
is that the real scheduled CronJob must run on time.

Failed Job objects age out via `ttlSecondsAfterFinished: 21600` (6h) and the CronJob
history limits, so this alert self-resolves once the failed Job is reaped. The Stale alert
is the backstop: if a job keeps failing on schedule, it will eventually cross its staleness
threshold.

### HomelabCronJobMissing

One rule per CronJob. Fires on `absent(kube_cronjob_created{...})`, `for: 1h`. The 1h hold
tolerates kube-state-metrics restarts and short scrape gaps. Guards against silent
deletion or rename of a CronJob object.

### HomelabCronJobSuspendedTooLong

Single rule. Fires when `kube_cronjob_spec_suspend == 1` for any tracked CronJob,
`for: 7d`.

```
kube_cronjob_spec_suspend{
  namespace=~"monitoring|democratic-csi|default",
  cronjob=~"resource-advisor-report|resource-advisor-apply-pr|truenas-management-plane-refresh|power-cost-ledger|tracearr-timescaledb-health"
} == 1
```

This is the backstop for the suspend exclusion in HomelabCronJobStale: a job toggled to
suspended in controlpanel and forgotten will not go stale, but will trip this after 7 days.

### HomelabCronJobTracearrTimescaleUnhealthy

`tracearr-timescaledb-health` turns TimescaleDB problems in the media-postgres `tracearr`
database into a failed run. See [Job Health Alert](./media-postgres.md#job-health-alert).
An extension that only lags the image's library fails the check once media-postgres has run
for two hours. The rollout and the automatic update Job finish inside that window without paging.
Failed, stale, or unstarted TimescaleDB jobs fail it immediately.
It is not in `HomelabCronJobRunFailed`, because that alert would stay firing until failed Jobs age out.
This alert fires when the CronJob's latest scheduled run is newer than its last success, `for: 10m`.
It clears when the next scheduled run succeeds. Before the first success, the CronJob creation
time stands in, so a failing first run still pages.

```
max by (namespace, cronjob) (kube_cronjob_status_last_schedule_time{namespace="default",cronjob="tracearr-timescaledb-health"})
> (
  max by (namespace, cronjob) (kube_cronjob_status_last_successful_time{namespace="default",cronjob="tracearr-timescaledb-health"})
  or max by (namespace, cronjob) (kube_cronjob_created{namespace="default",cronjob="tracearr-timescaledb-health"})
)
```

`scripts/test_timescaledb_health_alerts_promql.py` covers this alert and the check's stale rule with promtool in CI.

## Alertmanager Routing

The route tree in `alertmanagerconfig-homelab.yaml` explicitly delivers the `TrueNAS.*`, `Iris.*`, `SingaporePower.*`, `HomelabCronJob.*`, `Flux.*`, and [`Gatus.*`](./gatus.md#alerts) warning families and the [`ContainerOOMKilled`](./container-oom-alert.md) notice. Unmatched warning alerts reach the final null receiver. Keep this family's explicit matcher or its warnings will be silently dropped.

A route placed before the final `receiver: "null"` entry sends the family to
`critical-multi` (Discord + Telegram):

```yaml
- receiver: critical-multi
  matchers:
    - name: severity
      matchType: "="
      value: warning
    - name: alertname
      matchType: "=~"
      value: HomelabCronJob.*
```

The `alertname=~HomelabCronJob.*` matcher scopes this route to the CronJob family.
Other warning families need their own explicit route or reach the null receiver.

## Controlpanel Interaction

- Manual runs: jobs triggered from `controlpanel.khzaw.dev` (Managed CronJobs view) are
  named `<cronjob>-manual-<suffix>` with label `cronjob-name: <cronjob>`. HomelabCronJobRunFailed
  intentionally excludes them and only pages on numeric-suffixed scheduled Jobs. HomelabCronJobStale
  keys on the CronJob object's `last_successful_time`. The Control Panel creates standalone Jobs without a CronJob owner reference, so a successful manual run does not establish a successful scheduled run or clear this timestamp-based alert. Verify the next scheduled completion.
- Suspend: toggling suspend in controlpanel sets `kube_cronjob_spec_suspend=1`, which the
  Stale rule explicitly excludes via `unless`. A suspended job will never page as stale;
  HomelabCronJobSuspendedTooLong is the only signal that catches a forgotten suspend.
- Re-run: a stale or failed job can be re-triggered from the controlpanel Managed CronJobs
  view, or with `kubectl create job --from=cronjob/<name> -n <ns>`.

## Verification

```bash

flux reconcile kustomization monitoring -n flux-system --with-source

kubectl get prometheusrule -n monitoring cronjob-deadman -o yaml
kubectl get alertmanagerconfig -n monitoring homelab-alerting -o yaml

# Confirm the rule group and alert names loaded into Prometheus.
# (/api/v1/rules is not a PromQL query; use a short-lived port-forward + curl.)
kubectl port-forward -n monitoring svc/kube-prometheus-stack-prometheus 19090:9090 &
forward_pid=$!
curl -s 'http://localhost:19090/api/v1/rules' | \
  grep -o 'HomelabCronJob[A-Za-z]*' | sort -u
kill "$forward_pid"

# Confirm kube-state-metrics is exposing the source series for all four CronJobs.
kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 'kube_cronjob_status_last_successful_time'

# Seconds since last success per CronJob (should be well under the Stale threshold).
kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 'time() - max by (namespace, cronjob)(kube_cronjob_status_last_successful_time)'

# Confirm the suspend exclusion series exists (should be 0 for active jobs).
kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 'kube_cronjob_spec_suspend'
```
