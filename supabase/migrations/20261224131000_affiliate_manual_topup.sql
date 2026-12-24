-- Manual Admin top-ups must award the same lifetime referral commission as verified QRIS top-ups.
-- This function makes the balance credit, ledger entry, and affiliate commission atomic.
create or replace function public.admin_manual_topup_with_affiliate(
  p_user_id uuid,
  p_amount_idr bigint,
  p_description text,
  p_source text,
  p_reference_id text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance bigint;
begin
  if coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role','') <> 'service_role' then
    raise exception 'forbidden';
  end if;
  if p_user_id is null or p_amount_idr is null or p_amount_idr < 1000 or p_amount_idr > 100000000 then
    raise exception 'invalid_amount';
  end if;
  if p_source not in ('website','telegram') then raise exception 'invalid_source'; end if;
  if p_reference_id is null or length(trim(p_reference_id)) < 8 or length(trim(p_reference_id)) > 160 then
    raise exception 'invalid_reference';
  end if;

  select round(balance)::bigint into v_balance
  from public.profiles where id=p_user_id for update;
  if not found then raise exception 'user_not_found'; end if;

  update public.profiles
  set balance=balance+p_amount_idr, updated_at=now()
  where id=p_user_id
  returning round(balance)::bigint into v_balance;

  insert into public.rupiah_ledger(user_id,amount_idr,entry_type,reference_id,note)
  values(p_user_id,p_amount_idr,'topup',trim(p_reference_id),left(coalesce(p_description,'Top-up manual setelah pembayaran diterima'),200))
  on conflict(user_id,entry_type,reference_id) where reference_id is not null do nothing;
  if not found then raise exception 'duplicate_manual_topup_reference'; end if;

  perform public.kazama_affiliate_register_topup(p_user_id,p_source,p_amount_idr,trim(p_reference_id));
  return v_balance;
end;
$$;

revoke all on function public.admin_manual_topup_with_affiliate(uuid,bigint,text,text,text) from public, anon, authenticated;
grant execute on function public.admin_manual_topup_with_affiliate(uuid,bigint,text,text,text) to service_role;
