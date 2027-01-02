-- Keep the durable generation recovery lane active independently of the
-- optional Kosting scheduler process. This migration is staged in the review
-- branch and must not be applied to production until the owner approves it.
-- IMPORTANT: this route can invoke refund_stale_sml_submission for SML jobs
-- older than six hours with expired signed inputs. Review/approve that financial
-- behavior separately before applying this schedule.

select cron.unschedule(jobid)
from cron.job
where jobname = 'kazama-generation-monitor';

select cron.schedule(
  'kazama-generation-monitor',
  '*/5 * * * *',
  $job$
    select net.http_post(
      url := 'https://kazamaai.my.id/api/activity-monitor/generations',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-kazama-monitor-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'kazama_activity_monitor_secret' limit 1)
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 240000
    );
  $job$
);
