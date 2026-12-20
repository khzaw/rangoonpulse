---
title: AdGuard DNS Stack: Router Setup and Architecture
summary: Current operating guidance for AdGuard DNS Stack: Router Setup and Architecture.
status: active
owner: homelab
last_reviewed: 2026-12-20
---

# AdGuard DNS Stack: Router Setup and Architecture

## Purpose
This document explains:
- how AdGuard is exposed in this cluster,
- what DNS IP to configure on the router, and
- how AdGuard changes the overall DNS stack without changing GitOps DNS ownership.

## Current Deployment
- Namespace: `default`
- Primary HelmRelease: `apps/adguard/primary/helmrelease.yaml`
  - Flux Kustomization: `flux/kustomizations/adguard-primary.yaml`
  - node: `talos-7nf-osf`
  - DNS Service: `Service/adguard-dns`
    - type: `LoadBalancer`
    - IP: `10.0.0.233`
    - `externalTrafficPolicy: Local` (preserve source IPs for AdGuard query logs)
    - ports: TCP/UDP `53`
  - Web UI Service: `Service/adguard-main`
    - type: `ClusterIP`
    - web port: `80`
  - Web UI ingress:
    - hostname: `adguard.khzaw.dev`
    - ingress VIP: `10.0.0.231`
- Secondary HelmRelease: `apps/adguard/secondary/helmrelease.yaml`
  - Flux Kustomization: `flux/kustomizations/adguard-secondary.yaml`
  - node: `talos-uua-g6r`
  - DNS Service: `Service/adguard-secondary-dns`
    - type: `LoadBalancer`
    - IP: `10.0.0.234`
    - `externalTrafficPolicy: Local`
    - ports: TCP/UDP `53`
  - Web UI Service: `Service/adguard-secondary-main`
    - type: `ClusterIP`
    - web port: `80`
  - Web UI ingress:
    - hostname: `adguard2.khzaw.dev`
    - ingress VIP: `10.0.0.231`

## Router Configuration (What To Enter)
Use this LAN DNS server in router DHCP/DNS settings:
- Primary DNS: `10.0.0.233`
- Secondary DNS: `10.0.0.234`

Do not use:
- Kubernetes `ClusterIP` addresses (for example `10.109.x.x`), since they are cluster-internal only.

Recommended DNS policy:
- Primary DNS: `10.0.0.233`
- Secondary DNS: `10.0.0.234`

Avoid using public DNS as secondary (for example `1.1.1.1`, `8.8.8.8`) if you want consistent filtering, because many
clients will bypass AdGuard when a secondary resolver is present.

## How This Changes The DNS Stack
AdGuard changes recursive resolution for LAN clients; it does not replace authoritative DNS automation.

What stays the same:
- `external-dns` still manages Cloudflare records.
- App hostnames still resolve to ingress VIP `10.0.0.231`.
- cert-manager + ingress-nginx TLS flow is unchanged.

What changes:
- LAN clients query the AdGuard pair (`10.0.0.233`, `10.0.0.234`) from router DHCP/DNS settings.
- AdGuard applies filtering/policies and forwards to upstream resolvers.

Both instances override the exact name `rangoonpulse.${BASE_DOMAIN}` for the
private dashboard. Startup merges one `$dnsrewrite` rule into `user_rules`
on each PVC, preserving unrelated rules. With filtering enabled, A queries
return `${INGRESS_VIP}` and AAAA and HTTPS queries return no records, so
clients do not learn an alternate public destination. Keep the rule on both
resolvers and verify all three record types after a DNS change.

```mermaid
flowchart LR
  C["LAN Client"] --> A["AdGuard DNS A (10.0.0.233:53)"]
  C --> B["AdGuard DNS B (10.0.0.234:53)"]
  A --> U["Upstream Recursive DNS"]
  B --> U
  U --> F["Cloudflare Authoritative DNS"]
  F --> A
  F --> B
  A --> C
  B --> C
  C --> I["ingress-nginx (10.0.0.231)"]
```

## Operational Gotchas

### 1) AdGuard Wizard Can Change Web Port
After setup, AdGuard may switch web UI from `:3000` to `:80`.

If Kubernetes Service/Ingress still targets `3000`, `https://adguard.khzaw.dev` returns `502` from nginx.

Expected GitOps state:
- `apps/adguard/primary/helmrelease.yaml` -> `service.main.ports.http.port: 80`

### 2) Runtime Config Drift vs GitOps
AdGuard writes runtime config into `/adguard-data/conf/AdGuardHome.yaml` on the PVC. UI changes and setup wizard actions can
drift away from intended GitOps behavior.

Startup enforces runtime keys in
`apps/adguard/primary/helmrelease.yaml` and `apps/adguard/secondary/helmrelease.yaml` before launching AdGuard:
- `dns.upstream_mode: parallel` (queries configured DoH upstreams concurrently without per-IP probing; `fastest_addr` probes returned IPs and stalls `AAAA` lookups on this IPv4-only cluster)
- `dns.fastest_timeout: 1s`
- `dns.cache_size: 16777216`
- `dns.cache_ttl_min: 60`
- `dns.cache_ttl_max: 3600`
- `dns.cache_optimistic: true`
- `dns.upstream_timeout: 3s`
- `dns.ratelimit: 0` (private DNS must handle shared-client bursts)
- `http.address: 0.0.0.0:80`
- `dhcp.enabled: false` (router remains DHCP authority)
- `querylog.interval: 7d`
- `statistics.interval: 30d`

### Query logs and storage budget

Both instances rotate query logs every seven days and retain statistics for
30 days. Startup applies these intervals to existing PVC configuration as well
as newly seeded state, preserving other query-log and statistics settings.

AdGuard keeps the current and previous query-log files, so a seven-day rotation
can retain nearly 14 days on disk. Shortening the interval takes effect through
AdGuard's normal rotation; it does not clear query logs or statistics directly.

Each local-path claim declares a 2 GiB storage budget. The storage dashboard
compares directory usage against that request; local-path does not enforce it
as a filesystem quota. Check the node's backing filesystem for actual free
space before treating a high PVC percentage as an imminent disk-full condition.

### Upstream transport

Both AdGuards and [CoreDNS](./dns-reliability.md) read `DNS_UPSTREAM_IPS`
from `flux/cluster-settings.yaml`. On each start AdGuard replaces its default
upstreams with `https://<IP>/dns-query` entries in the configured order. This
applies to new and existing PVCs. Domain-specific routes, per-client settings,
bootstrap resolvers, filters and user rules remain independent.

AdGuard queries the defaults in parallel over HTTPS on TCP `443` with
certificate verification. The first entry, `1.1.1.2`, uses
[Cloudflare malware filtering](https://developers.cloudflare.com/1.1.1.1/ip-addresses/).
Other upstreams can answer first, so the list cannot guarantee that filtering.
AdGuard's own filters still apply.

### Private DNS burst policy

Both instances enforce `dns.ratelimit: 0`. Their DNS listeners are private to the
LAN and tailnet. AdGuard's default 20-query-per-second UDP limit groups IPv4
clients by `/24`; LAN clients share a bucket, and subnet-router SNAT also groups
remote clients together. Bursts can therefore silently lose queries even when
upstream resolution works. Reassess rate limiting before exposing DNS to
untrusted networks.

When diagnosing timeouts, compare A, AAAA, and HTTPS records from the affected pod
and its node's host network over UDP, TCP, and HTTPS. An AdGuard log reporting an
`HTTPS` question identifies DNS record type 65, not the upstream transport.
Fresh direct upstream probes and recent forwarding logs are needed because
optimistic cached answers can hide an upstream failure.

### Remote DNS redundancy

The AdGuard instances have separate nodes, storage, and rollout boundaries.
Remote clients have two independent paths to both DNS VIPs: the existing
`infrastructure/tailscale-subnet-router/` Connector pinned to the Pi and the DNS-only
`infrastructure/tailscale-dns-backup/` Connector on the primary node. Both
advertise and require approval for the same exact DNS `/32` prefixes. Their
rollouts are separate. Home networking, power, and Internet connectivity remain
shared dependencies.

LAN-only DNS checks cannot verify tailnet failover. During controlled failure
tests, use a client accepting subnet routes and Tailscale DNS, verify AdGuard
logs show the surviving router's pod address, and query through the client's
`100.100.100.100` forwarder. Test each router and each resolver independently;
restore client preferences and router state after testing.

The [Access dashboard](./dns-access-path-dashboard.md) shows both
AdGuard private DNS probes and each router's pod/node readiness, placement, and
resources. Its probes run inside the cluster; they do not continuously verify
remote-client failover. Gatus probe data becomes unavailable when the Pi is down,
while router telemetry remains available through kube-state-metrics on the main
node.

### LG webOS tracking policy

Both instances subscribe to [HaGeZi's LG webOS tracker list](https://github.com/hagezi/dns-blocklists#native).
Startup ensures that its `adblock/native.lgwebos.txt` subscription is enabled,
preserving existing filter subscriptions, their IDs, allowlists, and custom rules.
AdGuard downloads and refreshes the list using its normal filter-update mechanism.
A new subscription uses reserved filter ID `2026110301`; startup rejects a
collision with a different subscription without replacing the original config.

The list targets LG advertising, content-recognition, and telemetry endpoints,
including regional advertising CNAME targets. It does not blanket-block LG service,
account, content-store, or firmware-update domains. Other enabled lists still
apply, and upstream list contents can change. After a policy change, check both
blocked tracker names and allowed service names on each resolver independently.
DNS resolution checks do not replace testing playback and app updates on the TV.

This is domain-based filtering for all clients using these resolvers. Router DNS
forwarding can hide the originating device behind the router IP, so TV-specific
rules require direct client DNS or another source-preserving DNS path. DNS logs
show lookups and filtering decisions, not transmitted payloads or cached-IP traffic.

### 3) Do Not Store AdGuard State Behind `subPath` Mounts
AdGuard writes both runtime config and state into its data directory. In this cluster, mounting the PVC once at a neutral path
(`/adguard-data`) is safer than splitting `conf/` and `work/` behind separate `subPath` mounts.

Why this matters:
- a bad `subPath` mount can let AdGuard silently write into container overlay storage instead of the PVC,
- the app can appear healthy until the pod is recreated,
- after a reboot/reschedule, AdGuard comes back as a first-run install on `:3000`, and ingress still returns `502`.

Expected GitOps state:
- both AdGuard HelmReleases mount their PVC at `/adguard-data`
- container startup refuses to continue unless `/adguard-data` is an actual mounted volume

### 4) Do Not Make Two Active AdGuard Pods Share One Writable State Directory
Two active AdGuard instances should not share the same writable PVC for `conf/` and `work/`.

Why this matters:
- AdGuard stores runtime config, sessions, logs, and statistics in its data directory.
- Running two pods against one writable state tree risks conflicting writes and corrupt state.
- HA DNS should use separate PVCs per instance.

Safe pattern in this cluster:
- one PVC per AdGuard instance,
- the same GitOps-enforced baseline runtime tuning on both instances,
- independent runtime state unless a separately validated synchronization procedure is introduced.

### 4a) Keep Critical PVCs Outside The HelmRelease
AdGuard PVCs are GitOps-managed outside the HelmRelease.

Why this matters:
- uninstalling or renaming a HelmRelease can delete Helm-owned `local-path` PVCs,
- that wipes `AdGuardHome.yaml` and drops the pod back into first-run wizard mode,
- the process can still look superficially healthy unless the probes check the right ports.

Expected GitOps state:
- primary data claim: `PersistentVolumeClaim/adguard-primary-local-data`
- secondary data claim: `PersistentVolumeClaim/adguard-secondary-local-data`
- both claims are managed as standalone manifests beside the HelmRelease
- both claims are annotated `kustomize.toolkit.fluxcd.io/prune: disabled`

The claims are node-local. A node move requires a new claim on the target node
and a complete state copy with the source writer stopped. Keep the other DNS
instance serving throughout, compare the copied files before startup, and verify
DNS and persisted settings before removing the old claim. Never change only a
node selector or mount two active instances on one writable state directory.

### 4b) Bootstrap Missing Config Instead Of Falling Back To The Wizard
If a PVC is genuinely empty, container startup writes a minimal working `AdGuardHome.yaml` to the PVC before launching
AdGuard.

Current seeded baseline:
- web UI on `0.0.0.0:80`
- DNS on `0.0.0.0:53`
- DNS-over-HTTPS upstreams from `DNS_UPSTREAM_IPS` on both instances
- query log and statistics enabled
- DHCP disabled

This gives a working resolver immediately after a destructive data event instead of leaving DNS and ingress dead behind the
setup wizard on `:3000`.

### 5) Router DNS Rebind Protection
If DNS answers point public hostnames to private IPs (for example `10.0.0.231`), some routers block replies.

See:
- `docs/router-dns-rebind-private-a-records.md`

### 6) Seeing Real Client IPs In AdGuard Query Log
If AdGuard query logs show only a Kubernetes node IP, source NAT is happening before traffic reaches the pod.

Expected GitOps state:
- `apps/adguard/primary/helmrelease.yaml` and `apps/adguard/secondary/helmrelease.yaml` -> `service.dns.externalTrafficPolicy: Local`

Important:
- If all queries still appear as one IP after this change, that IP is usually the router (DNS proxy/relay mode).
- For per-device visibility, clients must query AdGuard directly (`10.0.0.233`) via DHCP or local DNS settings, not via router DNS forwarding.

### 7) Upgrade One AdGuard At A Time
Primary and secondary AdGuard reconcile through separate Flux `Kustomization` objects:
- `adguard-primary` -> `./apps/adguard/primary`
- `adguard-secondary` -> `./apps/adguard/secondary`

The primary rollout is gated on the secondary Flux `Kustomization` being Ready:
- both Kustomizations use `wait: true`
- each Kustomization health-checks its own `HelmRelease`
- `adguard-primary` has `dependsOn: adguard-secondary`
- Renovate uses file-specific branch prefixes so the same `adguard/adguardhome` tag bump opens separate PRs for
  `apps/adguard/primary/helmrelease.yaml` and `apps/adguard/secondary/helmrelease.yaml`

Use that split to avoid restarting both DNS services in the same rollout window. Recommended order:
1. reconcile `adguard-secondary`
2. verify `dig @10.0.0.234 ...` and pod health
3. reconcile `adguard-primary`
4. verify `dig @10.0.0.233 ...` and pod health

Changing `DNS_UPSTREAM_IPS` requeues all three consumers. Before publishing
that setting, use `flux suspend kustomization` on the active consumers and
record their initial states. Reconcile the root and verify the live
`cluster-settings` value. Resume and check the two AdGuards in the order
above, then resume `dns-reliability` and verify both CoreDNS replicas
reloaded the Corefile. Leave previously suspended consumers suspended.

### 8) Probes Must Catch Wizard Mode
AdGuard uses startup, readiness, and liveness probes that require:
- `/adguard-data/conf/AdGuardHome.yaml` to exist,
- TCP `80` to accept connections,
- TCP `53` to accept connections.

Why this matters:
- first-run wizard mode only listens on `:3000`,
- without explicit probes, Kubernetes can report the pod `Running` while DNS and ingress are both broken.

### 9) Keep ExternalDNS Annotation Ownership Aligned

Hostnames use the `external-dns.alpha.kubernetes.io/` annotation prefix.
`infrastructure/external-dns/helmrelease.yaml` selects that prefix explicitly.
Removing it without migrating the annotations can produce an empty desired
record set. Under `--policy=sync`, that risks deleting managed DNS records and
their ownership TXT records.

Expected GitOps state while the repository still has legacy annotations:

```yaml
- --annotation-prefix=external-dns.alpha.kubernetes.io/
```

Do not remove that flag until all hostname annotations have been migrated in one
controlled change. For future ExternalDNS upgrades, read the upstream release
notes before merge and test annotation or registry migrations with
`--dry-run=true` and `--policy=create-only` before returning to `sync`.

## Validation Commands
```bash
# Check AdGuard DNS service exposure
kubectl get svc -n default adguard-dns -o wide
kubectl get svc -n default adguard-secondary-dns -o wide
kubectl get svc -n default adguard-dns -o jsonpath='{.spec.externalTrafficPolicy}{"\n"}'
kubectl get svc -n default adguard-secondary-dns -o jsonpath='{.spec.externalTrafficPolicy}{"\n"}'

# Check web service and ingress backend port
kubectl get svc -n default adguard-main -o wide
kubectl get svc -n default adguard-secondary-main -o wide
kubectl describe ingress -n default adguard
kubectl describe ingress -n default adguard-secondary

# DNS resolution through AdGuard
dig @10.0.0.233 rangoonpulse.khzaw.dev +short
dig @10.0.0.234 rangoonpulse.khzaw.dev +short
dig @10.0.0.233 google.com +short
dig @10.0.0.234 google.com +short

# App health
flux get hr -n default adguard
flux get hr -n default adguard-secondary
flux get kustomizations -n flux-system | rg adguard
kubectl logs -n default deploy/adguard --tail=100
kubectl logs -n default deploy/adguard-secondary --tail=100
```
