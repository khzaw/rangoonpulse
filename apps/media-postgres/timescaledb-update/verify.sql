-- Post-update proof for update.sh. Prints 'problem:' lines for failures and 'waiting:' lines
-- while proof is pending; no output means the jobs are healthy under the new version.
-- Variables: t0 (update start), kicked (rescheduled job ids), window (verification time).
with stats as (
  select j.job_id, j.application_name, s.last_run_status, s.last_run_started_at,
         s.last_successful_finish, s.next_start
  from timescaledb_information.jobs j
  join timescaledb_information.job_stats s using (job_id)
  where j.scheduled
    and j.proc_name <> 'policy_telemetry'
)
select format('problem: job %s (%s) failed at %s: %s', job_id, proc_name, start_time, err_message)
from timescaledb_information.job_errors
where start_time >= :'t0'::timestamptz

union all

select format('problem: job %s (%s) last run %s', job_id, application_name, last_run_status)
from stats
where last_run_started_at >= :'t0'::timestamptz
  and last_run_status = 'Failed'

union all

select format('waiting: rescheduled job %s (%s) has not succeeded yet', job_id, application_name)
from stats
where job_id = any (:'kicked'::int[])
  and coalesce(last_successful_finish, '-infinity') < :'t0'::timestamptz

union all

-- Prove that the restarted scheduler runs jobs, unless none is due within the window.
select 'waiting: no TimescaleDB job has succeeded since the update'
where not exists (select 1 from stats where last_successful_finish >= :'t0'::timestamptz)
  and exists (select 1 from stats where next_start < :'t0'::timestamptz + :'window'::interval);
