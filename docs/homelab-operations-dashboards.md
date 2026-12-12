---
title: Grafana dashboards
summary: How to use Control Room, follow an issue into a focused view and interpret missing readings.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# Grafana dashboards

Start at [Control Room](https://grafana.khzaw.dev/d/homelab-control-room), the
default Grafana home. Review **Needs attention** first. Follow a dashboard link
to keep the selected time range. Expand the last row for detailed diagnostics.

| Folder | Dashboard | What to check |
| --- | --- | --- |
| Operations | [Control Room](https://grafana.khzaw.dev/d/homelab-control-room) | Failing checks, node readiness, Flux, alerts, full claims and DNS redundancy |
| Operations | [Workloads](https://grafana.khzaw.dev/d/node-capacity-overview) | [Node capacity](./node-capacity-dashboard.md), placement, restarts, Resource Advisor and Flux reconciliation |
| Operations | [Access](https://grafana.khzaw.dev/d/dns-access-paths) | [DNS and routing](./dns-access-path-dashboard.md), private ingress errors, certificates, public sites and shares |
| Operations | [Storage](https://grafana.khzaw.dev/d/storage-risk-overview) | Claim usage and growth, persistent workloads, NAS memory, API and NFS |
| Operations | [Iris](https://grafana.khzaw.dev/d/iris-overview) | [Mac telemetry](./iris-operations.md), gateway readiness and probes in both directions |
| Reports | [Energy](https://grafana.khzaw.dev/d/node-power-estimation) | [Power and cost](./power-estimation-dashboard.md) by host and durable monthly estimates for the whole homelab |

**Diagnostics** holds the dashboards shipped by kube-prometheus-stack.
Workloads links to the Kubernetes workload and pod views. Gatus owns endpoint
results, [Activity](./controlpanel-activity.md) owns change history, and
[Tuning](./resource-advisor.md) owns recommendation details and approvals.

## Reading Control Room

- Service checks cover all Gatus tiers. A pass needs a successful scrape and a
  result counter that advanced within 15 minutes. Compare fresh passes with
  distinct checks seen in the last hour. A removed check can appear stale for
  that hour. After a restart, allow time for a second check to complete.
- Flux counts distinct resources. An object enters the exception list when
  reconciliation is suspended or Ready differs from True. Brief transitions can
  appear before an alert fires.
- Firing alerts include warnings and critical alerts. The timeline shows the
  highest severity during each interval. A quiet interval requires a Watchdog
  heartbeat. Gaps mean that neither the heartbeat nor a matching alert was seen.
  A dark band indicates a clear interval.
- Check failures, unavailable scrape targets and claims at 90% or higher can
  appear before an alert fires. The same issue can also have an alert.
  Missing measurements stay unknown.

## Storage measurements

`infrastructure/monitoring/prometheusrule-homelab-ops-dashboards.yaml` supplies
the shared `homelab:pvc_*` series for Grafana and [Pulse](./controlpanel-pulse.md).
Group readings by namespace and claim before counting. Multiple nodes can
mount one volume. Storage starts with the kube-state-metrics claim inventory
so a missing measurement remains visible.

- Mounted volumes prefer kubelet statistics. For a missing NAS reading, match
  the claim's bound PV to `truenas-pvc-dataset-exporter`. The scrape namespace
  belongs to the exporter. Require a successful read less than 30 minutes old.
  The exporter caches NAS reads for 15 minutes and serves a scrape every two
  minutes. PVC usage alerts continue to use kubelet statistics.
- A `local-path` claim uses a hostPath directory. Its requested size is a budget
  on a shared filesystem. It enforces no quota. The usage exporter walks
  `/var/mnt/local-path-provisioner` on the primary node and
  `/var/lib/local-path-provisioner` on the utility node hourly. It publishes
  `du` measurements through an emptyDir and HTTP on port 9101. Talos mount
  permissions prevent sharing a host textfile directory between the root
  writer and the unprivileged node exporter. Match the current volume name to
  discard orphan directories. Allow 90 minutes between completed walks.
  Node filesystem alerts cover physical disk exhaustion.
- The seven-day forecast fits hourly usage over up to seven days. It requires
  growth since the 24-hour baseline and unchanged capacity across the fit.
  Treat a projected local breach as a budget review. NAS management and NFS
  reachability are separate probes. NAS memory comes from Netdata at
  `${NAS_IP}:6999`.

## Provisioning and verification

Each dashboard is a ConfigMap in `infrastructure/monitoring/` named
`grafana-dashboard-<uid>.yaml`. Keep the UID, the `<uid>.json` key and the
`grafana_folder` annotation aligned. The sidecar uses one file provider and
derives folders from directory names. Grafana's `default_home_dashboard_path`
points at `/tmp/dashboards/Operations/homelab-control-room.json`. A personal
or organization home preference can take precedence.

Run the query fixtures before publishing. After Flux reconciliation, verify
the provisioned folders and compare Storage coverage with the claim inventory.

```bash
python3 scripts/test_dashboard_promql.py --promtool promtool
kubectl get configmap -n monitoring -l grafana_dashboard=1 -o custom-columns='FOLDER:.metadata.annotations.grafana_folder,NAME:.metadata.name'
kubectl get prometheusrule -n monitoring homelab-ops-dashboards
kubectl get pvc -A
```
