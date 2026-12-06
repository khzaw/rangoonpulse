---
title: Comicarr
summary: Current Comicarr runtime, storage, BookOrbit library handoff, exposure, tuning, and credential ownership.
status: active
owner: homelab
last_reviewed: 2026-12-07
---

# Comicarr

Comicarr is the automated comic book and manga manager at `comicarr.khzaw.dev`.

## Contract

- source: `apps/comicarr/`
- Flux: `flux/kustomizations/comicarr.yaml`
- service: `comicarr.default.svc.cluster.local:8090`
- canonical hostname: `comicarr.khzaw.dev` (private ingress via `ingress-nginx`)
- health: `GET /api/health` (HTTP `200`, `{"status":"ok"}`, unauthenticated)
- placement: primary node (`amd64`)
- rollout: `Recreate`, `replicas: 1`
- HPA: `N/A` — single-writer SQLite database on an RWO `local-path` claim cannot scale horizontally
- updates: Renovate tracks `ghcr.io/frankieramirez/comicarr` semver tags and the pinned `app-template` chart
- temporary share: wired disabled-by-default as `share-comicarr.khzaw.dev` through `exposure-control` and `public-edge`

Image and resource values are authoritative in `apps/comicarr/helmrelease.yaml` and Resource Advisor policy rather than this doc.

## Storage And BookOrbit Integration

- `/config` -> `comicarr-config` (`2Gi` `local-path` `ReadWriteOnce`, node-affined SQLite database, `config.ini`, logs, and encryption keys; no repository-defined automated backup)
- `/downloads` -> shared `downloads` (`truenas-nvme-downloads` `ReadWriteMany`), matching SABnzbd and Transmission paths
- `/comics` -> shared `comics` (`50Gi` `truenas-nfs` `ReadWriteMany`, `subPath: comics`), mounted at `/comics` in BookOrbit
- `/manga` -> shared `comics` (`subPath: manga`), mounted at `/manga` in BookOrbit

Comicarr tags imported archives with `ComicInfo.xml` and writes them into `/comics` (and optionally `/manga`). BookOrbit exposes `/comics` as a separate `book_per_file` library so multi-issue comic series folders keep one reader entry per `.cbz`/`.cbr` issue without conflicting with the `book_per_folder` ebook library at `/books`. See [book library storage](./book-library-storage.md).

## Credentials And TLS

- `default/comicarr-admin-secret`: SOPS-encrypted operator record of the initial Comicarr administrator login (`USERNAME`, `PASSWORD`) configured during first-run setup; Comicarr persists its hashed admin account, encryption keys, and provider API keys (ComicVine, Prowlarr, SABnzbd, optional Metron) inside `/config/comicarr/`.
- managed TLS: cert-manager `Certificate` and Secret `default/comicarr-tls` issued by `letsencrypt-prod` for `comicarr.khzaw.dev`.

## Integration

- Flux: `flux/kustomizations/comicarr.yaml`
- Dynacat: Arr Stack bookmark, Health monitors, and `frankieramirez/comicarr` release watcher
- Gatus: `Media automation` check against `https://comicarr.khzaw.dev/api/health`
- exposure-control and public-edge: `comicarr` catalog entry, Tunnel route, and `share-comicarr-cname` alias (disabled by default)
- Resource Advisor: `comicarr` mapped to `apps/comicarr/helmrelease.yaml` in `infrastructure/resource-advisor/advisor.py`

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'comicarr|bookorbit|infra-storage-media|public-edge|exposure-control'
kubectl get hr,pod,pvc,ingress,certificate -n default | grep comicarr
curl -fsS --max-time 20 https://comicarr.khzaw.dev/api/health
```
