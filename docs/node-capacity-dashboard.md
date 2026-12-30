---
title: Workloads dashboard
summary: Node utilization, scheduling headroom, workload placement, Resource Advisor and Flux health.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# Workloads dashboard

Open [Workloads](https://grafana.khzaw.dev/d/node-capacity-overview) from
[Control Room](./homelab-operations-dashboards.md). Node selection scopes the
capacity table and usage charts. Namespace, workload and pod selections also
filter the owner and pod tables. Cluster totals, Advisor and Flux retain
their own scope.

## GitOps Objects

- ServiceMonitor: `infrastructure/monitoring/servicemonitor-kubelet-resource.yaml`
- Recording rules: `infrastructure/monitoring/prometheusrule-node-capacity-overview.yaml`
- Dashboard: `infrastructure/monitoring/grafana-dashboard-node-capacity-overview.yaml`
- Included by: `infrastructure/monitoring/kustomization.yaml`

## Reading the capacity table

Kubelet `/metrics/resource` supplies `node_cpu_usage_seconds_total` and
`node_memory_working_set_bytes`. Host usage divides these measurements by
`machine_cpu_cores` and `machine_memory_bytes` from cAdvisor. Request percentages
use allocatable resources.

**Free** is the latest Advisor preflight's free CPU after proposed increases,
without credit for pending decreases. **Reserve** protects rollout and job
overlap. **Spare** is free CPU minus the reserve. These three columns are in
millicores and expire after 15 minutes. Use the preflight age and the link to
[Tuning](./resource-advisor.md) to investigate missing values.

## Scheduling and rollout headroom

CPU utilization and CPU requests answer different questions. Kubernetes schedules
against requests even when a node is mostly idle. See [Flux reconciliation triage](./flux-reconciliation-alerts.md#cpu-reservation-and-rollout-failures) when low utilization coexists with unschedulable replacements.

Keep at least 1000m of primary-node CPU unreserved for rollout overlap and jobs.
Check placement-specific requests and the largest replacement pod before adding
or increasing reservations. Whole-cluster free CPU includes utility-node capacity
that pinned primary-node apps cannot use. Resource Advisor now hard-blocks CPU
increases unless each affected node retains the larger of 1000m or its largest
replacement pod plus 150m for a job. Separate PRs cannot spend unmerged downsize
savings. Its live preflight exposes the reserve and shortfall per node; see
[Resource Advisor's policy](./resource-advisor.md#node-capacity-and-headroom).
The [Git/CI capacity validator](./cpu-headroom-validation.md) applies the same reserve to
manual Git resource changes, scaling, and new workloads. Preflight rendered workload
manifests with `make check-capacity FILE=<rendered.yaml>` before pushing.

## Workload drilldowns

The lower panels pivot into Kubernetes workloads and pods:

- pod CPU: `pod_cpu_usage_seconds_total`
- pod RAM: `pod_memory_working_set_bytes`
- workload ownership: `namespace_workload_pod:kube_pod_owner:relabel`
- node placement filter: `kube_pod_info`

The workload table groups current pods by owner. CPU is a five-minute
average. Restart counts estimate counter increases in the stated window.
The one-hour OOM count includes containers that restarted and whose latest
termination reason was OOMKilled. Select a workload or pod name for the
corresponding Kubernetes dashboard under Diagnostics.

## Restarts

The full-width restart table lists every container whose last run ended in the
past 24 hours, newest first: when it stopped, namespace, pod, container, the
last termination reason and exit code, and its restarts in 24 hours and in the
last hour. Out of memory and any restart in the last hour are red. It follows
the namespace and pod selections. Select a pod for its memory and CPU over the
day; the panel link opens the control panel's
[restart list](./controlpanel-pulse.md#restarts), which adds each run's present
state and log. Its rows come from `kube_pod_container_status_last_terminated_*`
and `kube_pod_container_status_restarts_total`. The control panel links here
with `viewPanel=panel-14`, so keep that panel id.

## Flux and changes

The exception table shows unready or suspended resources from
`flux_resource_info`. The expanded row includes controller errors and p95
reconciliation duration by kind from `monitoring/flux-controllers`. Use
[Activity](./controlpanel-activity.md) to correlate these readings with
commits, rollouts, jobs and operator actions. Select the `flux-system`
namespace for controller resource usage and restarts.

## Verification

```bash

flux reconcile kustomization monitoring -n flux-system --with-source

kubectl get servicemonitor -n monitoring kubelet-resource -o yaml
kubectl get prometheusrule -n monitoring node-capacity-overview -o yaml
kubectl get configmap -n monitoring grafana-dashboard-node-capacity-overview -o yaml

kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 'homelab:node_host_cpu_utilization:ratio'

kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 'homelab:node_host_memory_utilization:ratio'
```
