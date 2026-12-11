---
title: Norish
summary: Private recipe manager with shared PostgreSQL and Valkey, a page renderer sidecar, and NAS-backed uploads.
status: active
owner: homelab
last_reviewed: 2026-12-11
---

# Norish

[Norish](https://norish.dev) keeps recipes, meal plans, and grocery lists at `https://receipes.khzaw.dev` through the private LAN/Tailscale ingress. The hostname is spelled `receipes`. It appears in `AUTH_URL`, the ingress, Dynacat, and Gatus; change them together.

## First Use

The first account created owns the server. Registration then closes; reopen it under **Admin > General > Allow new user registration**. Passwords live in PostgreSQL and have no Git-managed bootstrap, so there is no administrator credential on the Secrets page.

AI import of photos, PDFs, text, and video is off until a provider is set in admin settings. URL import works without it.

## Runtime

- Source: `apps/norish/`; Flux, HelmRelease, Deployment, and Service: `norish`
- Placement: primary node, beside PostgreSQL and Valkey
- Port `3000`; startup and liveness use `/api/v1/health/live`, readiness uses `/api/v1/health/ready`, which also checks PostgreSQL and Valkey
- UID/GID `1000`, read-only root filesystem, no capabilities, RuntimeDefault seccomp
- No HPA: one process owns the import queues, the nightly scheduler, and startup migrations, so the Deployment stays at one replica with `Recreate`
- Idle use is about 150Mi. The first URL import starts a Python parser that adds about 80Mi and stops when idle.

Image versions and resources are authoritative in the HelmRelease.

## Shared Components

| Component | Arrangement |
| --- | --- |
| PostgreSQL | Database and role `norish` on `media-postgres`. The `norish-database` pre-install/pre-upgrade hook creates them. The role has no elevated privileges and a 15-connection limit. |
| Valkey | Logical database `1` on `immich-valkey`, which Immich's release owns. Immich uses database `0`. Norish needs its `noeviction` policy and snapshots for queued jobs. |
| Page renderer | Not shared. Obscura runs as a sidecar at `ws://127.0.0.1:9222`. |

An Immich upgrade that restarts Valkey makes Norish unready until it reconnects. `FLUSHALL` on `immich-valkey` would drop jobs for both apps; use `FLUSHDB` on one database.

Norish fetches a recipe page directly, then through Obscura. Obscura refuses private addresses and has no Service port. FlareSolverr is left out on purpose: on the utility node it hits its CPU limit and times out on ordinary recipe pages that Obscura reads in seconds. Some sites still refuse both the direct fetch and Obscura. Enter those recipes by hand, or paste the text once an AI provider is set.

The renderer variables seed the settings on first start only. After that, **Admin > Page renderers** owns them. If `OBSCURA_CDP_TOKEN` is rotated, update the token there too.

## Storage

Claim `norish` (10Gi, `truenas-nfs`, kept on uninstall) holds images and videos at `/app/uploads`. `/tmp` is an `emptyDir`. Recipes, users, and settings are in PostgreSQL. Neither has a repository-defined backup; see [data protection](./data-protection.md).

## Credentials

`default/norish-secret` is SOPS-managed:

| Key | Use |
| --- | --- |
| `POSTGRES_PASSWORD` | Database hook; keep the password in `DATABASE_URL` identical |
| `DATABASE_URL` | Norish runtime connection |
| `MASTER_KEY` | Encrypts personal data in PostgreSQL. Norish refuses to start with a wrong key, and a lost key cannot be reset. To rotate, set `MASTER_KEY_PREVIOUS` to the old value for one start. |
| `OBSCURA_CDP_TOKEN` | Shared by Norish and the Obscura sidecar; at least 32 bytes |

After changing the database password, reconcile `secrets`, force the HelmRelease to rerun its hook, and restart the Deployment. Force the HelmRelease after a shared database rebuild as well.

cert-manager owns the Certificate and Secret `default/norish-tls`. The Secrets page has no managed-TLS view.

## Operator Integrations

- Dynacat: Apps bookmark, Health monitor, and `norish-recipes/norish` release watcher
- Gatus: `Personal apps` check of the ready endpoint through the canonical hostname
- Updates: Renovate tracks both images with their own version rules in `renovate.json`, because upstream tags carry `-beta` and `-norish.N` suffixes. Read the [release notes](https://docs.norish.dev/release-notes/0.28.0-beta) before merging; upstream pairs each Norish release with an Obscura version.
- Resource Advisor: normal policy, no request floor
- Exposure Control: `norish`, off by default, with Cloudflare Access at `share-norish.khzaw.dev`. That origin is in `TRUSTED_ORIGINS`.

## Verification

```bash
flux get kustomization norish -n flux-system
kubectl get hr,deploy,pvc,ingress,certificate -n default | grep norish
curl -fsS https://receipes.khzaw.dev/api/v1/health/ready
kubectl logs -n default deploy/norish -c main --since=30m
kubectl logs -n default deploy/norish -c obscura --since=30m
```

Then sign in and import a recipe by URL.
