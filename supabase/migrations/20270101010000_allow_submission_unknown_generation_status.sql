-- Allow the SML submission flow to persist ambiguous provider acknowledgements.
-- The request may have reached the provider even when the client timed out or
-- the provider response omitted a task identifier. This state must not be
-- collapsed into failed (which can trigger an unsafe refund) or left as
-- submitted (which hides the reconciliation requirement).
alter table public.generation_jobs
  drop constraint if exists generation_jobs_status_check;

alter table public.generation_jobs
  add constraint generation_jobs_status_check
  check (status = any (array[
    'queued'::text,
    'submitted'::text,
    'submission_unknown'::text,
    'processing'::text,
    'succeeded'::text,
    'failed'::text,
    'blocked'::text
  ]));
