#!/bin/sh
# Updates the TimescaleDB extension in the media-postgres tracearr database to the library
# version of this Job's image. Steps and fallback: docs/media-postgres.md#extension-updates.
# Exits 0 without changes when the extension already matches; any problem exits non-zero.
# Flux substitutes braced variables in this ConfigMap, so the script uses only the $name form.
set -eu
umask 077

setting() { printenv "$1" || echo "$2"; }
ROLLOUT_TIMEOUT=$(setting ROLLOUT_TIMEOUT 1800)
DRAIN_TIMEOUT=$(setting DRAIN_TIMEOUT 300)
VERIFY_TIMEOUT=$(setting VERIFY_TIMEOUT 1200)
READY_TIMEOUT=$(setting READY_TIMEOUT 300)
KEEP_DUMPS=$(setting KEEP_DUMPS 3)
BACKUP_DIR=$(setting BACKUP_DIR /backup/tracearr)
scripts=$(dirname "$0")

log() { echo "$(date -u +%H:%M:%SZ) $*"; }
fail() {
  log "FAILED: $*" >&2
  exit 1
}
sql() { psql -X -w -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
now() { date +%s; }
scale() { python3 "$scripts/tracerr_scale.py" "$@"; }
is_version() {
  case $1 in
    '' | *[!0-9.]* | .* | *.) return 1 ;;
  esac
}

# The image tag is the only input: its control file names the library to update to.
target=$(sed -n "s/^default_version = '\(.*\)'\$/\1/p" "$(pg_config --sharedir)/extension/timescaledb.control")
is_version "$target" || fail "cannot read the TimescaleDB version shipped in this image"

# Flux applies this Job alongside the HelmRelease, so wait until the server runs the new image.
log "waiting for media-postgres to serve TimescaleDB $target"
deadline=$(($(now) + ROLLOUT_TIMEOUT))
last_error=
while :; do
  if out=$(sql tracearr "select default_version || ' ' || coalesce(installed_version, 'missing')
                         from pg_available_extensions where name = 'timescaledb'" 2>&1); then
    offered=$(echo "$out" | cut -d ' ' -f 1)
    [ "$offered" = "$target" ] && break
    out="media-postgres offers TimescaleDB $offered"
  fi
  [ "$out" = "$last_error" ] || log "still waiting: $out"
  last_error=$out
  [ "$(now)" -lt "$deadline" ] || fail "media-postgres did not serve TimescaleDB $target within $ROLLOUT_TIMEOUT seconds"
  sleep 10
done
installed=$(echo "$out" | cut -d ' ' -f 2)

if [ "$installed" = "$target" ]; then
  log "tracearr already has TimescaleDB $target; nothing to do"
  exit 0
fi
is_version "$installed" || fail "tracearr has no installed TimescaleDB extension ($installed); not creating one"
[ "$(sql tracearr "select count(*) from pg_extension_update_paths('timescaledb')
                   where source = '$installed' and target = '$target' and path is not null")" = 1 ] ||
  fail "TimescaleDB has no update path from $installed to $target; nothing was changed"
log "tracearr has TimescaleDB $installed; updating to $target"

# Back up before any change. A failed or unreadable dump stops here.
mkdir -p "$BACKUP_DIR"
rm -f "$BACKUP_DIR"/*.partial
dump="$BACKUP_DIR/tracearr-$(date -u +%Y%m%dT%H%M%SZ)-timescaledb-$installed.dump"
log "backing up tracearr to $dump"
pg_dump -w -d tracearr -Fc --lock-wait-timeout=60s -f "$dump.partial" 2>/tmp/pg_dump.log || {
  cat /tmp/pg_dump.log >&2
  fail "pg_dump failed; nothing was changed"
}
pg_restore --list "$dump.partial" >/tmp/toc || fail "pg_restore cannot read the dump; nothing was changed"
tables=$(grep -c ' TABLE DATA ' /tmp/toc || true)
[ "$tables" -gt 0 ] || fail "the dump has no table data; nothing was changed"
sum=$(sha256sum "$dump.partial" | cut -d ' ' -f 1)
mv "$dump.partial" "$dump"
echo "$sum  $(basename "$dump")" >"$dump.sha256"
(cd "$BACKUP_DIR" && sha256sum -c -s "$(basename "$dump").sha256") || fail "the stored dump does not match its checksum"
log "verified dump: $(wc -c <"$dump") bytes, $(wc -l </tmp/toc) entries, $tables with table data, sha256 $sum"
ls -1 "$BACKUP_DIR"/tracearr-*.dump | sort -r | tail -n "+$((KEEP_DUMPS + 1))" | while read -r old; do
  rm -f "$old" "$old.sha256"
  log "removed old dump $(basename "$old")"
done

# Stop Tracerr. From here on, the exit trap always restores its original replica count.
replicas=$(scale replicas)
case $replicas in '' | *[!0-9]*) fail "cannot read deploy/tracerr replicas" ;; esac
scaled_down=
restore_tracerr() {
  attempt=1
  until scale set "$replicas"; do
    [ "$attempt" -lt 5 ] || return 1
    attempt=$((attempt + 1))
    sleep 5
  done
  scaled_down=
  log "restored deploy/tracerr to $replicas replicas"
}
on_exit() {
  status=$?
  if [ -n "$scaled_down" ] && ! restore_tracerr; then
    log "FAILED: could not restore deploy/tracerr; run kubectl scale -n default deploy/tracerr --replicas=$replicas" >&2
    status=1
  fi
  exit "$status"
}
trap on_exit EXIT
trap 'exit 143' TERM
trap 'exit 130' INT HUP

log "scaling deploy/tracerr from $replicas to 0"
scaled_down=1
scale set 0
deadline=$(($(now) + DRAIN_TIMEOUT))
clients="select count(*) from pg_stat_activity where datname = 'tracearr' and backend_type = 'client backend'"
until [ "$(sql postgres "$clients")" = 0 ]; do
  if [ "$(now)" -ge "$deadline" ]; then
    sql postgres "select format('connected: %s as %s from %s', coalesce(nullif(application_name, ''), 'unnamed client'),
                                usename, coalesce(client_addr::text, 'local socket'))
                  from pg_stat_activity where datname = 'tracearr' and backend_type = 'client backend'" >&2
    fail "tracearr still has client connections after $DRAIN_TIMEOUT seconds; the extension was not changed"
  fi
  sleep 5
done
log "tracearr has no client connections"

# The update must be the only command of a fresh session. The loader restarts the job scheduler.
t0=$(sql postgres "select now()")
psql -X -w -v ON_ERROR_STOP=1 -d tracearr -c 'ALTER EXTENSION timescaledb UPDATE'
updated=$(sql tracearr "select extversion from pg_extension where extname = 'timescaledb'")
[ "$updated" = "$target" ] || fail "tracearr reports TimescaleDB $updated after the update"
log "tracearr now has TimescaleDB $updated"

restore_tracerr

# Failed jobs keep their retry backoff; send them through the scheduler now.
failed=$(sql tracearr "select string_agg(job_id::text, ' ' order by job_id)
                       from timescaledb_information.jobs j
                       join timescaledb_information.job_stats s using (job_id)
                       where j.scheduled and j.proc_name <> 'policy_telemetry' and s.last_run_status = 'Failed'")
for job in $failed; do
  sql tracearr "select alter_job($job, next_start => now())" >/dev/null
  log "rescheduled failed job $job to run now"
done

log "waiting for TimescaleDB jobs to succeed under the new version"
deadline=$(($(now) + VERIFY_TIMEOUT))
while :; do
  if ! report=$(psql -X -w -At -v ON_ERROR_STOP=1 -d tracearr -v t0="$t0" -v kicked="{$(echo "$failed" | tr ' ' ',')}" \
    -v window="$VERIFY_TIMEOUT seconds" -f "$scripts/verify.sql" 2>&1); then
    report="waiting: the verification query failed: $report"
  fi
  if echo "$report" | grep -q '^problem:'; then
    echo "$report" >&2
    fail "TimescaleDB jobs failed after the update; the backup is $dump"
  fi
  [ -n "$report" ] || break
  if [ "$(now)" -ge "$deadline" ]; then
    echo "$report" >&2
    fail "TimescaleDB jobs did not prove healthy within $VERIFY_TIMEOUT seconds"
  fi
  sleep 15
done
sql tracearr "select format('job %s (%s): %s, last success %s', job_id, application_name, last_run_status, last_successful_finish)
              from timescaledb_information.jobs j
              join timescaledb_information.job_stats s using (job_id)
              where j.scheduled and j.proc_name <> 'policy_telemetry'
              order by job_id"

if [ "$replicas" -gt 0 ]; then
  deadline=$(($(now) + READY_TIMEOUT))
  until scale ready "$replicas"; do
    [ "$(now)" -lt "$deadline" ] || fail "deploy/tracerr did not become ready within $READY_TIMEOUT seconds"
    sleep 10
  done
fi
log "TimescaleDB $installed -> $target update complete"
