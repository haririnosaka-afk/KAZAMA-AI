-- Remove only obsolete scheduled calls whose routes no longer exist.
-- This migration is staged in the review branch and must not be applied to production
-- until the owner explicitly approves the production change.
do $$
declare
  stale_job record;
begin
  for stale_job in
    select jobid
    from cron.job
    where command ilike '%/api/telegram/auto-delivery%'
       or command ilike '%/api/seedance/cleanup%'
  loop
    perform cron.unschedule(stale_job.jobid);
  end loop;
end;
$$;
