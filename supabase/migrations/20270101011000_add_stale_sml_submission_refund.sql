-- Atomically close an orphaned SML submission and refund its original charge.
-- The caller must be the server-side service role. The worker separately checks
-- that all signed reference inputs have expired before invoking this function.
create or replace function public.refund_stale_sml_submission(p_job_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_job record;
  v_amount bigint;
begin
  v_role := coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role', '');
  if v_role <> 'service_role' then
    raise exception 'forbidden';
  end if;

  select id, user_id, provider, status, provider_job_id, provider_task_id,
         result_url, token_reference, created_at
    into v_job
    from public.generation_jobs
   where id = p_job_id
   for update;

  if not found
     or v_job.provider <> 'kupe_sml'
     or v_job.status <> 'submission_unknown'
     or v_job.provider_job_id is not null
     or v_job.provider_task_id is not null
     or v_job.result_url is not null
     or v_job.created_at > now() - interval '6 hours'
     or v_job.token_reference is null then
    return 0;
  end if;

  perform public.refund_rupiah(
    v_job.user_id,
    v_job.token_reference,
    'Pengembalian biaya: video tidak berhasil dikonfirmasi dan tautan referensi telah kedaluwarsa'
  );

  select amount_idr
    into v_amount
    from public.rupiah_ledger
   where user_id = v_job.user_id
     and entry_type = 'refund'
     and reference_id = v_job.token_reference;

  update public.generation_jobs
     set status = 'failed',
         error_message = 'Video tidak berhasil dikonfirmasi. Biaya telah dikembalikan ke saldo.',
         generation_options = coalesce(generation_options, '{}'::jsonb)
           || jsonb_build_object('submission_reconciliation', 'expired_inputs_refunded',
                                 'refunded_at', now()),
         updated_at = now()
   where id = v_job.id
     and status = 'submission_unknown';

  return coalesce(v_amount, 0);
end;
$function$;

revoke all on function public.refund_stale_sml_submission(uuid) from public, anon, authenticated;
grant execute on function public.refund_stale_sml_submission(uuid) to service_role;
