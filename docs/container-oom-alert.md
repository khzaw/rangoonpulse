---
title: Container OOM-Kill Alert
summary: PrometheusRule notice for containers that were OOM-killed and restarted, sourced from kube-state-metrics and routed to Discord/Telegram, with the memory check to run before raising a limit.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# Container OOM-Kill Alert

The kubelet restarts an OOM-killed container within seconds, so a kill leaves nothing to notice but a restart count. `ContainerOOMKilled` reports each one through the existing Alertmanager -> Discord/Telegram path. It is a notice, not a page: the nodes are small, and an occasional kill is expected.

## GitOps Objects

- PrometheusRule: `infrastructure/monitoring/prometheusrule-container-oom.yaml` (name `container-oom`, namespace `monitoring`, label `release: kube-prometheus-stack`)
- AlertmanagerConfig route: `infrastructure/monitoring/alertmanagerconfig-homelab.yaml` (`severity=warning` + `alertname=ContainerOOMKilled` -> `critical-multi`)
- Wired in: `infrastructure/monitoring/kustomization.yaml`

Both source series come from kube-state-metrics, so the alert adds no scrape and no metric.

## Alert

Rule group `homelab-container-oom.rules`, interval `1m`, `severity: warning`, no `for`.

```
(
  sum by (namespace, pod, container) (
    increase(kube_pod_container_status_restarts_total[1h])
  ) > 0
)
and on (namespace, pod, container)
(
  max by (namespace, pod, container) (
    kube_pod_container_status_last_terminated_reason{reason="OOMKilled"}
  ) == 1
)
```

- The restart counter gives the moment and the last-terminated reason gives the cause. The reason stays `OOMKilled` until the container exits for another reason or the pod is replaced, so alone it would not clear, and the counter alone would report every restart.
- It covers every namespace and fires at the first evaluation after kube-state-metrics reports the restart, within about two minutes of the kill.
- It clears an hour after the last kill, or sooner when the pod is replaced or the container restarts for another reason. A resolved message means that an hour has passed, not that anything was fixed.
- Further kills of the same container within that hour stay in the same alert and send nothing new until Alertmanager's 4h repeat.
- cAdvisor's `container_oom_events_total` is not the source. Its series goes away with the killed container, usually before a scrape has seen the kill.

Not reported:

- Init containers, and Job pods that fail without restarting in place (`restartPolicy: Never`). [CronJob alerts](./cronjob-deadman-alerts.md) cover the scheduled jobs.
- Kills by Talos's userspace OOM controller. The alert reports what the kubelet records as `OOMKilled`, which is a kernel OOM kill; the Talos controller is a separate mechanism with its own record. See [Talos userspace OOM](./talos-userspace-oom-control-plane-cgroups.md).
- A kill in a pod's first minute, before Prometheus has scraped its restart count. A container that keeps getting killed is reported from the second kill.
- A kill while kube-state-metrics is down, when it then comes back as a new pod. A rolling update of kube-state-metrics leaves no such gap.

## When It Fires

`kubectl describe pod` shows the kill under `Last State`, with its finish time. One kill needs no action. For a container that keeps getting killed:

1. Compare RSS plus page cache with the limit, not working set. Data written to an NFS volume that has not yet reached the NAS is charged to the container and cannot be reclaimed, so an app that writes large files there can be killed while its working set is a fraction of the limit. Query both at a 15s step for the ten minutes before the kill:

   ```
   container_memory_rss{namespace="<ns>", pod="<pod>", container="<container>"}
   container_memory_cache{namespace="<ns>", pod="<pod>", container="<container>"}
   ```

2. Where the repository owns the writer, sync at intervals instead of raising the limit, as [Comicarr's page optimizer](./comicarr.md#page-optimization) does. Otherwise raise the memory limit in the app's HelmRelease, and count the page cache in the new value.
3. A kill during a Comicarr import leaves that archive unoptimized. The [backfill](./comicarr.md#page-optimization) picks it up.

## Alertmanager Routing

Warning alerts reach Discord and Telegram only through an explicit route; an unmatched warning ends at the null receiver. This alert has its own route, placed before the final `receiver: "null"` entry:

```yaml
- receiver: critical-multi
  matchers:
    - name: severity
      matchType: "="
      value: warning
    - name: alertname
      matchType: "="
      value: ContainerOOMKilled
```

It inherits the root grouping by `alertname` and `namespace`, so containers killed in one namespace around the same time arrive in one message.

## Verification

```bash
kubectl get prometheusrule -n monitoring container-oom

# The receiver an OOM notice reaches; an unrelated warning should print the null receiver.
kubectl exec -n monitoring alertmanager-kube-prometheus-stack-alertmanager-0 -c alertmanager -- \
  amtool --alertmanager.url=http://localhost:9093 config routes test \
  severity=warning alertname=ContainerOOMKilled namespace=default

# Containers whose last exit was an OOM kill, whenever it happened.
kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 \
  'kube_pod_container_status_last_terminated_reason{reason="OOMKilled"}'
```

`scripts/test_container_oom_alerts_promql.py` runs the rule through promtool: a kill alerts and clears an hour later, while other restart reasons, old kills, and a kube-state-metrics pod change stay quiet. CI runs it with the other monitoring PromQL tests.
