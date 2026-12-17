---
title: Open Net Worth
summary: Private single-user finance app with a shared PostgreSQL database, restricted SQL console and startup dumps on TrueNAS.
status: active
owner: homelab
last_reviewed: 2026-12-17
---

# Open Net Worth

Open [Open Net Worth](https://opennetworth.khzaw.dev) on the LAN or Tailscale.
Use the instance password in `default/opennetworth-secret` (`AUTH_PASSWORD`) on
[Control Panel Secrets](https://controlpanel.khzaw.dev/#secrets). Choose a model
provider during first-run setup. The deployment supplies no AI subscription,
provider keys, bank connections or local model server.

## Runtime

`apps/opennetworth/helmrelease.yaml` runs the upstream image on the ARM64 utility
node. One process serves the UI and API, runs migrations and schedules jobs.
A single replica with `Recreate` avoids overlapping writers and duplicate tasks.
There is no HPA. The main container requests 50m CPU and 256Mi memory, capped at
750m and 768Mi. The provisioning Job and backup init container each request
25m and 32Mi only while running.

The private nginx Ingress allows 200 MiB uploads and streams assistant responses.
Loopback trust starts disabled. The app accepts forwarded headers from the pod
network for HTTPS session cookies. Ingress `default/opennetworth` consumes
Certificate and TLS Secret `default/opennetworth-tls` for `opennetworth.khzaw.dev`.
cert-manager uses `letsencrypt-prod`. Check TLS metadata in Kubernetes because
the Secrets page inventories only Git-managed credentials.

## Database and credentials

The pre-install and pre-upgrade Job provisions `opennetworth` on
[media-postgres](./media-postgres.md). Only the Job uses `media-postgres-secret`.
The app owns its database with a 15-connection ceiling. A separate
`opennetworth_sql` login has two connections. The app grants it read access to
eligible tables after migrations and checks that credential tables remain
inaccessible. Neither login can create roles or databases.

The SOPS source is `infrastructure/secrets/default/opennetworth-secret.yaml`.
The Control Panel can reveal and edit its five keys.

- `POSTGRES_PASSWORD` feeds the hook, backup and app. `SQL_CONSOLE_PASSWORD`
  feeds the hook and app. Use URL-safe passwords since Kubernetes expands them
  into the two connection URLs. Reconcile Secrets after rotation, force a Helm
  upgrade to update the roles, then restart the pod to reload its environment.
- `AUTH_PASSWORD`, `AUTH_SESSION_KEY` and `AUTH_API_TOKEN` seed the database
  on first use. Editing the Secret alone cannot rotate existing values. Change
  the password and token in the app and keep the encrypted recovery values in
  sync. Protect database dumps as credentials. Connector and model credentials
  added in Settings belong to the instance.

## Persistence and recovery

The retained 1Gi `opennetworth-home` claim mounts at `/home/onw` for attachments,
settings files and CLI state. It uses `local-path` on the utility node because
Open Net Worth checks that its maintenance and automation locks belong to UID
1000. The NAS reports those files as owned by UID 0. Copy the home directory
with the app stopped before moving nodes. Cache and temporary files use a
512Mi ephemeral volume.

Only the backup init container mounts the retained 2Gi `opennetworth` claim
on `truenas-nfs`. The dumps exclude the home directory, which needs a separate
copy for recovery.

On each new pod, the backup init container writes a custom-format PostgreSQL
dump, checks its contents list with `pg_restore --list`, and keeps the three
newest successful dumps in `dumps/` outside the app mount. A failed dump or
check prevents startup. This ordering allows `ONW_MIGRATE_ASSUME_BACKUP=1`
for [upstream PostgreSQL migrations](https://github.com/open-net-worth-ai/open-net-worth/blob/main/docs/product/operations/upgrading.md#using-postgresql-instead-of-sqlite).
The in-app file backup omits PostgreSQL. Pod starts are irregular and repeated
starts can replace older dumps. There is no scheduled or offsite backup.

For recovery, stop writers and preserve both claims before starting any new pods.
Restore a selected dump into a clean database with the same roles, verify the
schema and ledger, and pair it with the matching home directory. Follow the
[restore rules](./data-protection.md#restore-rules). A successful archive listing
alone cannot demonstrate a working restore.

## Operations

- Dynacat links to the app, checks the internal `/api/health` endpoint and
  watches `open-net-worth-ai/open-net-worth-releases`. Gatus checks the same
  path over private HTTPS every five minutes. Readiness uses the database-backed
  `/api/auth/status` endpoint.
- Renovate tracks the chart, app and PostgreSQL client images. Control Panel
  Updates shows the installed main image and chart. Resource Advisor can propose
  adjustments under the standard maturity and capacity rules.
- Exposure Control targets `opennetworth.default.svc.cluster.local:8080`.
  `share-opennetworth.khzaw.dev` defaults to disabled with Cloudflare Access.
  Keep the instance password enabled.

```sh
flux get kustomization opennetworth -n flux-system
flux get helmrelease opennetworth -n default
kubectl -n default get deployment,svc,pvc,ingress opennetworth
kubectl -n default get certificate opennetworth-tls
curl -fsS https://opennetworth.khzaw.dev/api/health
curl -fsS https://opennetworth.khzaw.dev/api/auth/status
```

Expect status `ok` and a required login from an unauthenticated client. Verify
login, ledger access and the SQL access status in Settings after upgrades.
