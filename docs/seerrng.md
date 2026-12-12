---
title: SeerrNG
summary: Current SeerrNG runtime, storage, cross-media integrations, exposure, tuning, and credential ownership.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# SeerrNG

SeerrNG is the cross-media request and discovery manager at `seerr.khzaw.dev` (with `entertainment.khzaw.dev` aliased via CNAME).

## Contract

- source: `apps/seerrng/`
- Flux: `flux/kustomizations/seerrng.yaml`
- service: `seerrng.default.svc.cluster.local:5055`
- canonical hostname: `seerr.khzaw.dev` (private ingress via `ingress-nginx`, plus `entertainment.khzaw.dev` alias via `seerr-entertainment-cname`)
- health: `GET /api/v1/status` (HTTP `200`, JSON with `version`, unauthenticated)
- placement: primary node (`amd64`)
- rollout: `Recreate`, `replicas: 1`
- HPA: `N/A` — single-instance upstream contract with a single-writer SQLite database on an RWO `local-path` claim
- updates: Renovate tracks `ghcr.io/snapetech-org/seerrng` semver tags and the pinned `app-template` chart
- temporary share: wired disabled-by-default as `share-seerr.khzaw.dev` through `exposure-control` (`id: seerr`) and `public-edge`

Image and resource values are authoritative in `apps/seerrng/helmrelease.yaml` and Resource Advisor policy rather than this doc.

## Storage And Persistence

- `/app/config` -> `seerrng` (`2Gi` `local-path` `ReadWriteOnce`, node-affined SQLite database `db/db.sqlite3`, `settings.json`, logs, and caches; no repository-defined automated backup)
- Runs non-root as UID/GID `1000:1000` (`node`) with `fsGroup: 1000`, `RuntimeDefault` seccomp, no privilege escalation, and all Linux capabilities dropped.

## Credentials And TLS

- application credentials: none committed to Git — SeerrNG authenticates users against Jellyfin and persists provider API keys (Jellyfin, Sonarr, Radarr, Prowlarr, SABnzbd, Audiobookshelf) inside `/app/config/settings.json` and `/app/config/db/db.sqlite3`.
- managed TLS: cert-manager `Certificate` and Secret `default/seerr-tls` issued by `letsencrypt-prod` for `seerr.khzaw.dev` and `entertainment.khzaw.dev`.

## Private Sign-In

Requests to the two private ingress hosts without an API key skip SeerrNG's
shared rate limits at API entry, user lookup and sign-in. Each counts
traffic from the same ingress address together. Lumen displays a sign-in
warning for a 429 from any of them. Password verification, the local account
cooldown, password reset limits and endpoint-specific quotas still apply.

The HelmRelease mounts `private-login.cjs` and loads it at Node startup.
It changes the three middleware skip functions and the provider cache save
timer (see Background Work) in memory. It checks the
HTTP `Host` header because ingress preserves the private host and the share
proxy rewrites it to the internal Service. API key clients and temporary
shares keep the upstream limits. Keep SeerrNG in production mode so sessions
and background tasks continue to work.

After image upgrades, check both private hosts with an unauthenticated
`GET /api/v1/settings/public` and a signed-in `GET /api/v1/user/<id>/settings/main`.
Discover needs both category lists. Expect HTTP 200 without the shared
`RateLimit-Policy` header. If upstream code for a patch target changes, the
startup hook logs `SeerrNG source changed, keeping upstream behavior for <name>`
and leaves that behavior in place.

## Background Work

SeerrNG is used for occasional movie and series requests, so it runs no
scheduled jobs. Every job is disabled in runtime settings
(`settings.json` `jobs.<id>.enabled: false`, set with
`POST /api/v1/settings/jobs/<id>/enabled`). A job needs a stated reason before
it gets a schedule again. Request dispatch to Radarr and Sonarr and
notification delivery use their own outbox retry timers, not scheduled jobs.

- Availability: Jellyfin Enhanced's `TriggerSeerrScanOnItemAdded` calls
  `POST /api/v1/settings/jobs/jellyfin-recently-added-scan/run` (60 s debounce)
  when Jellyfin adds an item. Manual runs work on disabled jobs. Run other
  scans on demand from Settings > Jobs.
- Features that only progress through a job: movie collection queues
  (`movie-collection-queue`), watch-ahead episode requests
  (`jellyfin-watch-ahead`), download progress on request cards
  (`download-sync`), stalled download replacement (`download-recovery`),
  Readarr retries, follows and external request lists. Enable the matching job
  before relying on one.
- Provider cache: SeerrNG restores `/app/config/cache/provider-cache-*.json` at
  startup and saves it on graceful shutdown. The startup hook removes the
  15-minute save timer, which rewrote every file in full (about 100 MB each
  time). A crash loses only entries added since the last graceful shutdown.

## Integration

- Flux: `flux/kustomizations/seerrng.yaml`
- Homelab backends: Jellyfin, Radarr (HD + 4K), Sonarr (HD + 4K), Prowlarr indexer search, read-only Live Download Progress via Transmission and SABnzbd, and optional Audiobookshelf / BookOrbit integrations configured in SeerrNG runtime settings
- Jellyfin Home Screen Sections: keep the `Discover`, `DiscoverMovies` and
  `DiscoverTV` sections disabled. They page through SeerrNG Discover until they
  collect enough unrequested titles and keep paging after errors. A 429 from
  the API key rate limit, or TMDB's 500-page limit, makes one home-screen load
  loop until Jellyfin restarts, at hundreds of requests a second and a full CPU
  core in SeerrNG. `MyJellyseerrRequests` makes one request per load.
- Dynacat: Apps bookmark, Health monitors (Services, Arr and Download Health, Media Stack), and `snapetech-org/seerrng` release watcher
- Gatus: `Media and library` check against `https://seerr.khzaw.dev/api/v1/status`
- exposure-control and public-edge: `seerr` catalog entry targeting `seerrng`, Tunnel route, and `share-seerr-cname` alias (disabled by default)
- Resource Advisor: `seerrng` mapped to `apps/seerrng/helmrelease.yaml` with `burst_request_floor` policy (`100m` CPU / `576Mi` memory floor) in `infrastructure/resource-advisor/advisor.py`

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'seerrng|dynacat|gatus|public-edge|exposure-control|resource-advisor'
kubectl get hr,pod,pvc,ingress,certificate -n default | grep seerr
curl -fsS --max-time 20 https://seerr.khzaw.dev/api/v1/status
```
