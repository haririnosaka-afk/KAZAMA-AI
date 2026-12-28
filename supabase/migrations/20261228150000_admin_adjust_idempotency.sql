create or replace function public.admin_adjust_rupiah_idempotent(
  p_user_id uuid,
  p_amount_idr bigint,
  p_description text,
  p_reference_id text
)
returns bigint
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_balance bigint;
  v_existing_amount bigint;
begin
  if coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role', '') <> 'service_role' then
    raise exception 'forbidden';
  end if;

  if p_user_id is null or p_amount_idr is null or p_amount_idr >= 0 or p_amount_idr < -100000000 then
    raise exception 'invalid_amount';
  end if;

  if p_reference_id is null or length(trim(p_reference_id)) < 8 or length(trim(p_reference_id)) > 160 then
    raise exception 'invalid_reference';
  end if;

  select round(balance)::bigint
    into v_balance
    from public.profiles
    where id = p_user_id
    for update;

  if not found then
    raise exception 'user_not_found';
  end if;

  select amount_idr
    into v_existing_amount
    from public.rupiah_ledger
    where user_id = p_user_id
      and entry_type = 'admin_adjustment'
      and reference_id = trim(p_reference_id)
    limit 1;

  if found then
    if v_existing_amount = p_amount_idr then
      raise exception 'duplicate_admin_adjustment_reference';
    end if;
    raise exception 'admin_adjustment_reference_conflict';
  end if;

  if v_balance < abs(p_amount_idr) then
    raise exception 'insufficient_balance';
  end if;

  update public.profiles
    set balance = balance + p_amount_idr,
        updated_at = now()
    where id = p_user_id
    returning round(balance)::bigint into v_balance;

  insert into public.rupiah_ledger(user_id, amount_idr, entry_type, reference_id, note)
    values (
      p_user_id,
      p_amount_idr,
      'admin_adjustment',
      trim(p_reference_id),
      left(coalesce(p_description, 'Koreksi saldo admin'), 200)
    );

  return v_balance;
end;
$function$;

revoke all on function public.admin_adjust_rupiah_idempotent(uuid, bigint, text, text) from public;
revoke all on function public.admin_adjust_rupiah_idempotent(uuid, bigint, text, text) from anon;
revoke all on function public.admin_adjust_rupiah_idempotent(uuid, bigint, text, text) from authenticated;
grant execute on function public.admin_adjust_rupiah_idempotent(uuid, bigint, text, text) to service_role;
