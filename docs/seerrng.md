---
title: SeerrNG
summary: Current SeerrNG runtime, storage, cross-media integrations, exposure, tuning, and credential ownership.
status: active
owner: homelab
last_reviewed: 2026-12-09
---

# SeerrNG

SeerrNG is the cross-media request and discovery manager at `seerrng.khzaw.dev`, deployed alongside `seerr.khzaw.dev`.

## Contract

- source: `apps/seerrng/`
- Flux: `flux/kustomizations/seerrng.yaml`
- service: `seerrng.default.svc.cluster.local:5055`
- canonical hostname: `seerrng.khzaw.dev` (private ingress via `ingress-nginx`)
- health: `GET /api/v1/status` (HTTP `200`, JSON with `version`, unauthenticated)
- placement: primary node (`amd64`)
- rollout: `Recreate`, `replicas: 1`
- HPA: `N/A` — single-instance upstream contract with a single-writer SQLite database on an RWO `local-path` claim
- updates: Renovate tracks `ghcr.io/snapetech-org/seerrng` semver tags and the pinned `app-template` chart
- temporary share: wired disabled-by-default as `share-seerrng.khzaw.dev` through `exposure-control` and `public-edge`

Image and resource values are authoritative in `apps/seerrng/helmrelease.yaml` and Resource Advisor policy rather than this doc.

## Storage And Persistence

- `/app/config` -> `seerrng` (`2Gi` `local-path` `ReadWriteOnce`, node-affined SQLite database `db/db.sqlite3`, `settings.json`, logs, and caches; no repository-defined automated backup)
- Runs non-root as UID/GID `1000:1000` (`node`) with `fsGroup: 1000`, `RuntimeDefault` seccomp, no privilege escalation, and all Linux capabilities dropped.

## Credentials And TLS

- application credentials: none committed to Git — SeerrNG authenticates users against Jellyfin and persists provider API keys (Jellyfin, Sonarr, Radarr, Prowlarr, Audiobookshelf) inside `/app/config/settings.json` and `/app/config/db/db.sqlite3`.
- managed TLS: cert-manager `Certificate` and Secret `default/seerrng-tls` issued by `letsencrypt-prod` for `seerrng.khzaw.dev`.

## Integration

- Flux: `flux/kustomizations/seerrng.yaml`
- Dynacat: Apps bookmark, Health monitors (Services, Arr and Download Health, Media Stack), and `snapetech-org/seerrng` release watcher
- Gatus: `Media and library` check against `https://seerrng.khzaw.dev/api/v1/status`
- exposure-control and public-edge: `seerrng` catalog entry, Tunnel route, and `share-seerrng-cname` alias (disabled by default)
- Resource Advisor: `seerrng` mapped to `apps/seerrng/helmrelease.yaml` with `burst_request_floor` policy (`100m` CPU / `576Mi` memory floor) in `infrastructure/resource-advisor/advisor.py`

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'seerrng|dynacat|gatus|public-edge|exposure-control|resource-advisor'
kubectl get hr,pod,pvc,ingress,certificate -n default | grep seerrng
curl -fsS --max-time 20 https://seerrng.khzaw.dev/api/v1/status
```
