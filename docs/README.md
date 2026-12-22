# Rangoonpulse Documentation

Operating reference for maintainers and agent sessions. Use this index to find the source files, constraints, and verification procedure for the affected component. Agent sessions start with [`AGENTS.md`](../AGENTS.md).

All repository documentation is public. These guides retain technical context needed to operate this deployment; personal notes and conversation history do not belong here. [`ideas.md`](../ideas.md) holds unresolved proposals separately from implemented behavior.

## Repository And Configuration

- [`architecture.md`](./architecture.md): source-of-truth map and cross-cutting touch points
- [`knowledge-base-conventions.md`](./knowledge-base-conventions.md): current-only documentation policy and checks
- [`docs-site.md`](./docs-site.md): Starlight documentation portal built from `docs/` and served at `rangoonpulse.khzaw.dev/docs/`
- [`diagrams.md`](./diagrams.md): D2 diagram sources, pinned render pipeline, freshness check, and layout rules
- [`shared-cluster-settings.md`](./shared-cluster-settings.md): Flux substitutions and shared constants
- [`dependency-updates-renovate-and-flux-image-automation.md`](./dependency-updates-renovate-and-flux-image-automation.md): Renovate and image-promotion ownership
- [`service-onboarding.md`](./service-onboarding.md): required app/operator integrations and live completion evidence
- [`cpu-headroom-validation.md`](./cpu-headroom-validation.md): Git/CI and live preflight, rollout/job reserves, and runtime snapshots
- [`kubernetes-upgrade.md`](./kubernetes-upgrade.md): Talos Kubernetes upgrades, recovery data, bootstrap manifests, and verification

## Networking, DNS, And Access

- [`agent-access.md`](./agent-access.md): direct workstation access, external agent enrollment through Tailscale, RBAC checks, revocation, and Talos access
- [`networking.md`](./networking.md): three access paths, DNS ownership, and topology
- [`canal.md`](./canal.md): Talos-owned CNI bootstrap, image compatibility, controlled updates, and network verification
- [`lan-access.md`](./lan-access.md): private LAN/Tailscale path and LAN-device proxies
- [`mac-mini-edge.md`](./mac-mini-edge.md): Mac mini OpenClaw/Hermes edge and SSH VIP
- [`iris-operations.md`](./iris-operations.md): native launchd telemetry, readiness, and independent cluster sentinel
- [`adguard-dns-stack-overview.md`](./adguard-dns-stack-overview.md): dual AdGuard architecture and rollout safety
- [`dns-reliability.md`](./dns-reliability.md): cluster DNS separation and Flux timeout diagnosis
- [`public-edge-and-exposure-control.md`](./public-edge-and-exposure-control.md): permanent-public and temporary-share routing
- [`exposure-cli.md`](./exposure-cli.md): native CLI usage, kubectl quick start, share settings, JSON output, and troubleshooting
- [`share-host-authentication.md`](./share-host-authentication.md): share-host authentication trust boundary
- [`travel-center.md`](./travel-center.md): remote-readiness probes and limitations
- [`router-dns-rebind-private-a-records.md`](./router-dns-rebind-private-a-records.md): private DNS and rebind protection
- [`transmission-optional-vpn.md`](./transmission-optional-vpn.md): direct/VPN runtime routing contract

## Storage, Stateful Services, And Recovery

- [`talos-kubelet-image-garbage-collection.md`](./talos-kubelet-image-garbage-collection.md): current CRI image-retention policy and `/var` accounting
- [`talos-userspace-oom-control-plane-cgroups.md`](./talos-userspace-oom-control-plane-cgroups.md): Talos userspace OOM and API recovery
- [`media-postgres.md`](./media-postgres.md): shared TimescaleDB consumers, automatic extension updates, and local-storage tradeoff
- [`book-library-storage.md`](./book-library-storage.md): shared ebook/audiobook claims, app-state separation, and data-preserving changes
- [`gatus.md`](./gatus.md): Git-managed service checks, 60s-tier alerts, PostgreSQL history, and monitoring integration
- [`interview-prep.md`](./interview-prep.md): ITVP persistence and image promotion
- [`retirement.md`](./retirement.md): Retirement SQLite and Litestream protection
- [`seventyfivesoft.md`](./seventyfivesoft.md): 75 Soft SQLite and Litestream protection
- [`vaultwarden.md`](./vaultwarden.md): Vaultwarden app/PostgreSQL storage and recovery
- [`prometheus-storage.md`](./prometheus-storage.md): Prometheus TSDB and Alertmanager state storage and recovery
- [`storage-cleanup.md`](./storage-cleanup.md): destructive storage cleanup safety
- [`data-protection.md`](./data-protection.md): repository-defined data-protection coverage and gaps
- [`truenas-networking-and-csi.md`](./truenas-networking-and-csi.md): TrueNAS console policy, routing, and CSI recovery

## Monitoring And Operations Surfaces

- [`resource-advisor.md`](./resource-advisor.md): current Resource Advisor contract
- [`controlpanel-pulse.md`](./controlpanel-pulse.md): cockpit node, power, PVC, and pod-placement telemetry
- [`controlpanel-activity.md`](./controlpanel-activity.md): cockpit timeline of commits, Flux rollouts, operator actions, and job runs
- [`flux-reconciliation-alerts.md`](./flux-reconciliation-alerts.md): Flux readiness alerts and source, image-publication, rollback, and capacity triage
- [`homelab-operations-dashboards.md`](./homelab-operations-dashboards.md): Grafana home, operational views, Energy and diagnostic folders
- [`dashboards-dynacat.md`](./dashboards-dynacat.md): Dynacat configuration and widget constraints
- [`dns-access-path-dashboard.md`](./dns-access-path-dashboard.md): Access, DNS, ingress traffic, certificates and public shares
- [`node-capacity-dashboard.md`](./node-capacity-dashboard.md): Workloads, node capacity, placement and Flux reconciliation
- [`power-estimation-dashboard.md`](./power-estimation-dashboard.md): power models, tariff automation, and monthly cost collection for Kubernetes nodes, Iris, and TrueNAS
- [`metrics-server-operational-metrics.md`](./metrics-server-operational-metrics.md): live Kubernetes Metrics API
- [`flux-web-ui.md`](./flux-web-ui.md): Flux Operator UI and controller-manifest caveat
- [`cronjob-deadman-alerts.md`](./cronjob-deadman-alerts.md): scheduled-job staleness and failure alerts
- [`container-oom-alert.md`](./container-oom-alert.md): notice for OOM-killed containers and the memory check before raising a limit

## Secrets

- [`secrets-inventory.md`](./secrets-inventory.md): SOPS-managed Secret names and consumers
- [`secrets-management.md`](./secrets-management.md): SOPS, Flux, control-panel editing, and key lifecycle
- [`github-credentials.md`](./github-credentials.md): credential locations, operation-specific permissions, reuse, and rotation
- [`grafana-admin-credentials.md`](./grafana-admin-credentials.md): encrypted bootstrap and persisted admin-password rotation

## Service Contracts

- [`bazarr.md`](./bazarr.md): subtitle background-job concurrency, persistence, and performance settings
- [`speedtest.md`](./speedtest.md): scheduled tests, file cache store, ephemeral PHP bytecode cache, and runtime verification
- [`study-services-livesync-anki-bookorbit.md`](./study-services-livesync-anki-bookorbit.md): Obsidian LiveSync, Anki, BookOrbit, and shared book storage
- [`reactive-resume.md`](./reactive-resume.md): Reactive Resume and printer sidecar
- [`bentopdf.md`](./bentopdf.md): private browser PDF tools, HPA, and operator integrations
- [`romm.md`](./romm.md): ROM library, shared PostgreSQL provisioning, and expandable NAS storage
- [`miniflux.md`](./miniflux.md): private RSS reader, shared PostgreSQL, and encrypted administrator bootstrap
- [`opennetworth.md`](./opennetworth.md): private finance app, shared PostgreSQL roles, first sign-in and startup dumps
- [`norish.md`](./norish.md): private recipe manager, shared PostgreSQL and Valkey, and the page renderer sidecar
- [`shelfmark.md`](./shelfmark.md): Shelfmark runtime and storage
- [`seerrng.md`](./seerrng.md): SeerrNG cross-media request manager runtime, storage, exposure, and tuning
- [`comicarr.md`](./comicarr.md): Comicarr comic/manga automation, storage, and BookOrbit handoff
- [`subarr.md`](./subarr.md): Subarr private access, SQLite state, and media storage
- [`tracerr.md`](./tracerr.md): Tracerr/Tracearr naming, database, Redis, and secrets
- [`isponsorblocktv.md`](./isponsorblocktv.md): headless device setup and networking
- [`live-tv-services.md`](./live-tv-services.md): Nodecast TV and Tunarr runtime, storage, and hardware access
- [`static-site-deployment.md`](./static-site-deployment.md): self-built static-site promotion and public-edge ownership
- [`lofi.md`](./lofi.md): permanently public lofi stream player, Tunnel route, and resource limits
- [`neoburglish.md`](./neoburglish.md): permanently public Burmese typing page, Tunnel route, and resource limits

## Commands

- [`ops-command-cheatsheet.md`](./ops-command-cheatsheet.md): durable day-two commands

## Project-Local Skills

Use the smallest matching skill under `.agents/skills/`:

- `rangoonpulse-shared-worktree`
- `rangoonpulse-service-deploy`
- `rangoonpulse-upgrade`
- `rangoonpulse-cluster-conventions`
- `rangoonpulse-access-and-edge`
- `rangoonpulse-adguard-dns`
- `rangoonpulse-resource-advisor`

## Maintenance Rule

When implementation changes, update or delete the owning docs in the same change. Do not add a historical record. Preserve only the minimum rationale required to explain a current constraint, and use Git history for everything else.
