---
title: Access dashboard
summary: DNS path redundancy, ingress requests, public checks, share activity and certificate health.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# Access dashboard

Open [Access](https://grafana.khzaw.dev/d/dns-access-paths) from
[Control Room](./homelab-operations-dashboards.md). The dashboard lives in
`infrastructure/monitoring/grafana-dashboard-dns-access-paths.yaml`.

## DNS and router checks

Gatus queries the private `gatus.${BASE_DOMAIN}` A record through each AdGuard
VIP and CoreDNS every 60 seconds. Only successful results contribute to latency.
The CoreDNS p95 line measures requests across the service. Expand the final
row for CoreDNS scrape failures, SERVFAIL responses and router resources.

`homelab:gatus_check_success` requires a successful scrape and a recent result
counter increase. A failed check is zero and a missing result leaves a gap.
Gatus runs on the Pi. Prometheus and Grafana depend on the primary node.

`homelab:dns_router_ready` uses kube-state-metrics to match
`ts-homelab-subnet-router-*` and `ts-homelab-dns-backup-*`. A router counts
only when its pod and hosting node are Ready. Two Ready pods can share one
node. Check the distinct node count and expand the final row for placement,
IP, CPU and working set. Loss of the collector makes these readings unknown.

These probes exercise private resolution from inside the cluster. Verify
upstream recursion, Tailscale tunnel reachability and forwarding separately.
Both DNS `/32` routes must remain approved on both routers. Use the client
checks in [remote DNS redundancy](./adguard-dns-stack-overview.md#remote-dns-redundancy)
to verify failover.

## Traffic and certificates

- The private ingress table sorts by estimated 5xx responses over the last
  hour. It counts requests through ingress-nginx, including health checks.
  See [request metrics](./networking.md#ingress-request-metrics) for the
  available dimensions and their limits.
- Public site checks traverse Cloudflare. Exposure Control counts active
  shares and reports decisions, lifecycle changes and reconciliation errors.
  The charts sum counter increases across pods. Open Public access for the
  identity and expiry of individual shares.
- `ServiceMonitor/monitoring/cert-manager` selects the controller's
  `http-metrics` port. It keeps certificate readiness, expiration, scheduled
  renewal and ClusterIssuer readiness. A certificate needs a value of one on
  the `condition="True"` series. The scrape's `exported_namespace` identifies
  the certificate owner. Missing inventory leaves readiness unknown.
- The expanded row compares Ingress path hosts with TLS host entries by exact
  name. This checks declared coverage. Verify actual renewal and expiry in
  the certificate table.

## Verification

```bash
kubectl get configmap -n monitoring grafana-dashboard-dns-access-paths
kubectl get service -n cert-manager cert-manager -o jsonpath='{.spec.ports[*].name}'
kubectl get certificates -A
kubectl exec -n monitoring prometheus-kube-prometheus-stack-prometheus-0 -c prometheus -- \
  promtool query instant http://localhost:9090 'count(certmanager_certificate_ready_status{condition="True"})'
```
