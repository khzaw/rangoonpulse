---
title: Media PostgreSQL
summary: Current shared TimescaleDB consumers, local storage, tuning rationale, extension-update automation, secrets, and backup gap.
status: active
owner: homelab
last_reviewed: 2026-12-11
---

# Media PostgreSQL

`media-postgres` is a shared PostgreSQL 16 plus TimescaleDB service for:

- Tracerr: `tracearr`
- Reactive Resume: `reactive_resume`
- Speedtest Tracker: `speedtest_tracker`
- BookOrbit: `bookorbit`
- RomM: `romm`, provisioned by its own pre-install/pre-upgrade hook; see [RomM](./romm.md)
- Miniflux: `miniflux`, provisioned by its own pre-install/pre-upgrade hook; see [Miniflux](./miniflux.md)
- Norish: `norish`, provisioned by its own pre-install/pre-upgrade hook; see [Norish](./norish.md)
- [Open Net Worth](./opennetworth.md) uses `opennetworth` with a 15-connection owner and a separate two-connection SQL reader provisioned by its Helm hook.
- Gatus: `gatus`, provisioned by its own pre-install/pre-upgrade hook; see [Gatus](./gatus.md)

Monthly homelab power costs (Kubernetes nodes plus Iris from enrollment) reuse the existing maintenance database `postgres`,
adding only `power_estimation.monthly_cost`. A post-install/post-upgrade hook
provisions limited writer/reader roles without changing the server Deployment.
The weekly collector, read-only Grafana datasource, and backup limits
are covered in [power estimation](./power-estimation-dashboard.md#durable-monthly-homelab-totals).

Immich uses its own PostgreSQL and is not part of this service.

## Runtime

- source: `apps/media-postgres/`
- storage: 20Gi `local-path`
- memory request: 1536Mi
- memory limit: 8Gi
- `max_connections=100`
- `max_locks_per_transaction=2048`
- Timescale telemetry disabled

Local storage is intentional for PostgreSQL durability, latency, WAL, and Timescale chunk workloads. The cost is primary-node affinity and a shared failure domain.

The elevated lock table is required by Tracearr hypertables with many chunks. The memory ceiling supports large backfills and continuous-aggregate refreshes.

## TimescaleDB Scope

Only `tracearr` has the TimescaleDB extension. The image installs it in `postgres` and `template1` on first boot. The init script removes it from both before it creates any application database. Every database created later, including those from app-owned hooks, therefore starts without it. Do not install the extension anywhere else. Each database that holds an unused copy runs its own TimescaleDB scheduler process. That copy also pins a library version that later images must keep shipping.

### Extension Updates

Image upgrades replace the server library and can raise the PostgreSQL minor version, but `tracearr` keeps loading the library that matches its own extension version. An old extension can break on a newer PostgreSQL minor. For example, TimescaleDB versions without upstream fix [timescale/timescaledb#11015](https://github.com/timescale/timescaledb/pull/11015) fail every scheduler-run job on PostgreSQL 16.16 with SQLSTATE 24000 `cannot drop portal "" while it is being set up`. The update has no downgrade path.

The `tracearr-timescaledb-update` Job in `apps/media-postgres/timescaledb-update/` updates the extension after every `timescale/timescaledb` rollout:

- Trigger: Renovate bumps the Job's image in the same change as media-postgres. A Job template is immutable, so the `kustomize.toolkit.fluxcd.io/force: enabled` annotation makes Flux delete and recreate the Job whenever its spec changes. A script change does the same through the ConfigMap hash. Otherwise the finished Job and its pod stay in place and never rerun.
- Target: the library version shipped in the Job's own image. Flux applies the Job alongside the HelmRelease, so it waits up to 30 minutes for media-postgres to offer that version. If `tracearr` already has it, the Job exits 0 without touching anything.
- Backup: `pg_dump -Fc` of `tracearr` into `tracearr/` on the `media-postgres-backup` PVC, verified with `pg_restore --list` and a SHA-256 file. The newest three dumps are kept. If the backup fails, the Job stops before changing anything.
- Update: the Job scales `deploy/tracerr` to zero and waits up to five minutes until `tracearr` has no client backends. It then runs `ALTER EXTENSION timescaledb UPDATE` as the only command of a fresh `psql -X` session, and the loader restarts the database's job scheduler. The Job never restarts media-postgres. An exit trap restores Tracerr's original replica count on success, failure, deadline, or eviction.
- Verification: failed jobs keep their retry backoff, so the Job sends them through the scheduler with `alter_job(<id>, next_start => now())`. It then waits up to 20 minutes until each of them, and at least one job that comes due in that time, succeeds under the new version. A `job_errors` row or failed run after the update, or Tracerr not becoming ready, fails the Job.

The Job uses `backoffLimit: 0`, because a retry would find the extension already updated and exit 0. A failed Job stays visible, and its log names the problem and the backup. Its ServiceAccount can only get and scale `deploy/tracerr`, and it connects as `postgres`. vaultwarden-postgres has no TimescaleDB extension in any database, so it needs no update.

To rerun the Job, for example after a failed rollout is fixed:

```bash
kubectl delete job -n default tracearr-timescaledb-update
flux reconcile kustomization media-postgres -n flux-system
kubectl logs -n default -f job/tracearr-timescaledb-update
```

Each dump's file name records the extension version it was taken from. Restoring it needs that TimescaleDB version and the `timescaledb_pre_restore()`/`timescaledb_post_restore()` procedure; follow the [restore rules](./data-protection.md#restore-rules).

If the Job cannot run, do the same steps by hand:

1. Back up `tracearr` with `pg_dump -Fc` inside the pod. Verify the file with `pg_restore --list` and match its SHA-256 after download.
2. Scale `deploy/tracerr` to zero and wait until `tracearr` has no client backends.
3. Run `ALTER EXTENSION timescaledb UPDATE` as the only command of a fresh `psql -X` session. Do not restart media-postgres.
4. Scale Tracerr back up, run `SELECT alter_job(<job_id>, next_start => now())` for each failed job, then confirm that `timescaledb_information.job_stats` reports success and `job_errors` has no new rows. A foreground `CALL run_job` does not prove the fix because it can succeed while scheduled runs fail.

### Job Health Alert

The hourly `tracearr-timescaledb-health` CronJob in `apps/media-postgres/timescaledb-health/` runs `check.sql` in a read-only session as the `tracearr` role. That role owns the database and its jobs. The check fails in three cases:

- The installed extension still differs from the image's library two hours after media-postgres started. Inside that window the update Job is expected to finish, so the check only logs the pending update. A server restart for any reason starts the window again.
- A scheduled job has gone longer than three schedule intervals, and at least two hours, without a success.
- A due job has not started for an hour.

The telemetry reporter is ignored. A failed scheduled run raises `HomelabCronJobTracearrTimescaleUnhealthy` through Discord and Telegram; see [CronJob alerts](./cronjob-deadman-alerts.md). The failed pod's log names each problem. An extension mismatch alert means the update Job failed or never ran; read its log first. To confirm a fix, run the check on demand with `kubectl create job -n default --from=cronjob/tracearr-timescaledb-health tracearr-timescaledb-health-manual-$(date +%s)`. The alert itself clears only after the next scheduled run succeeds.

## Secrets

All database credentials are SOPS-managed:

- `media-postgres-secret`
- `power-ledger-db`, limited ledger writer/reader passwords and snapshot push token; the monitoring copy contains only the Grafana reader password
- `tracerr-db-secret`
- `reactive-resume-db-secret`
- `speedtest-tracker-secret`
- `bookorbit-secret`
- `romm-secret`, consumed by RomM and its database-provisioning hook
- `miniflux-secret`, consumed by Miniflux and its database-provisioning hook
- `norish-secret`, consumed by Norish and its database-provisioning hook
- `opennetworth-secret`, consumed by Open Net Worth, its startup dump and its provisioning hook
- `gatus-secret`, consumed by Gatus and its database-provisioning hook

Initialization creates roles and databases on first boot only. Keep init configuration and Secret values aligned when rebuilding storage.

RomM's hook creates or updates its role/database against both existing and newly initialized servers. Its credentials are not injected into the shared database release, so installing RomM does not roll media-postgres. One API worker, one scan worker, and a 30-connection role limit bound its share of the 100-connection budget.

Miniflux uses the same app-owned hook pattern without changing this release.
Its five-connection runtime pool and eight-connection role limit bound its share
of the existing connection budget.

Norish uses the same pattern with a 15-connection role limit above its
ten-connection pool.

Gatus also provisions its own restricted role without rolling the shared database.
A 16-connection role limit bounds its ten concurrent endpoint evaluations and dashboard queries.

## Backup Status

The extension update Job dumps `tracearr` to `media-postgres-backup` (1Gi `truenas-nfs`, Flux pruning disabled). Open Net Worth dumps its own database on [pod startup](./opennetworth.md#persistence-and-recovery). Both retain the newest three copies. The repository defines no scheduled dump, physical backup, snapshot, or offsite copy for media-postgres. A shared database increases the blast radius of storage loss; do not treat local-path persistence as backup.

## Verification

```bash
flux get kustomization media-postgres -n flux-system
kubectl get hr,pod,pvc -n default | grep media-postgres
kubectl logs -n default deploy/media-postgres --since=30m
kubectl get job -n default tracearr-timescaledb-update
kubectl logs -n default job/tracearr-timescaledb-update --tail=20
kubectl exec -n default deploy/media-postgres -- psql -X -U postgres -d tracearr \
  -c "select default_version, installed_version from pg_available_extensions where name = 'timescaledb'" \
  -c "select job_id, last_run_status, last_successful_finish from timescaledb_information.job_stats order by job_id"
```

`installed_version` must equal `default_version`. Every job must show a recent success, except the telemetry reporter, which never runs while telemetry is off.
