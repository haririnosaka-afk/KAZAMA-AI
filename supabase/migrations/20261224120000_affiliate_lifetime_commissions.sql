-- KAZAMA AI Affiliate: 10% lifetime commission on each successfully settled top-up.
-- Website and Telegram remain isolated by the source column.
alter table public.kazama_affiliate_commissions
  drop constraint if exists kazama_affiliate_commissions_referral_id_key;
alter table public.kazama_affiliate_commissions
  add column if not exists topup_reference text,
  add column if not exists topup_amount_idr bigint,
  add column if not exists commission_rate_percent numeric(5,2) not null default 10.00;
update public.kazama_affiliate_commissions set commission_rate_percent=5.00
  where topup_reference is null and commission_rate_percent=10.00;
create unique index if not exists kazama_affiliate_commissions_source_topup_reference_key
  on public.kazama_affiliate_commissions(source, topup_reference)
  where topup_reference is not null;
create index if not exists kazama_affiliate_commissions_referral_history_idx
  on public.kazama_affiliate_commissions(referral_id, created_at desc);

create table if not exists public.kazama_affiliate_withdrawal_events (
  id uuid primary key default gen_random_uuid(),
  withdrawal_id uuid not null references public.kazama_affiliate_withdrawals(id) on delete cascade,
  source text not null check (source in ('website','telegram')),
  user_id uuid not null,
  old_status text,
  new_status text not null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists kazama_affiliate_withdrawal_events_history_idx
  on public.kazama_affiliate_withdrawal_events(withdrawal_id, created_at desc);
alter table public.kazama_affiliate_withdrawal_events enable row level security;
revoke all on public.kazama_affiliate_accounts, public.kazama_affiliate_referrals,
  public.kazama_affiliate_commissions, public.kazama_affiliate_withdrawals,
  public.kazama_affiliate_withdrawal_events from anon, authenticated;
grant all on public.kazama_affiliate_accounts, public.kazama_affiliate_referrals,
  public.kazama_affiliate_commissions, public.kazama_affiliate_withdrawals,
  public.kazama_affiliate_withdrawal_events to service_role;

create or replace function public.kazama_affiliate_log_withdrawal_event()
returns trigger language plpgsql security definer set search_path = '' as $affiliate$$
begin
  if tg_op = 'INSERT' then
    insert into public.kazama_affiliate_withdrawal_events(withdrawal_id,source,user_id,old_status,new_status,note)
    values(new.id,new.source,new.user_id,null,new.status,'Pengajuan penarikan dibuat');
  elsif new.status is distinct from old.status then
    insert into public.kazama_affiliate_withdrawal_events(withdrawal_id,source,user_id,old_status,new_status,note)
    values(new.id,new.source,new.user_id,old.status,new.status,nullif(left(coalesce(new.admin_note,''),500),''));
  end if;
  return new;
end;
$$;
revoke all on function public.kazama_affiliate_log_withdrawal_event() from public, anon, authenticated;
grant execute on function public.kazama_affiliate_log_withdrawal_event() to service_role;
drop trigger if exists kazama_affiliate_withdrawal_event_trigger on public.kazama_affiliate_withdrawals;
create trigger kazama_affiliate_withdrawal_event_trigger
after insert or update of status on public.kazama_affiliate_withdrawals
for each row execute function public.kazama_affiliate_log_withdrawal_event();

drop function if exists public.kazama_affiliate_register_topup(uuid,text,bigint);

create or replace function public.kazama_affiliate_register_topup(
  p_user_id uuid, p_source text, p_amount_idr bigint, p_reference_id text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare r public.kazama_affiliate_referrals%rowtype; award bigint;
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','') <> 'service_role' then raise exception 'forbidden'; end if;
  if p_source not in ('website','telegram') or p_amount_idr is null or p_amount_idr <= 0
     or p_reference_id is null or length(trim(p_reference_id))=0 then return 0; end if;
  select * into r from public.kazama_affiliate_referrals
    where source=p_source and referred_user_id=p_user_id for update;
  if not found then return 0; end if;
  if not exists(select 1 from public.kazama_affiliate_accounts where user_id=r.referrer_user_id and source=p_source) then return 0; end if;
  award := floor(p_amount_idr::numeric * 0.10)::bigint;
  if award <= 0 then return 0; end if;
  insert into public.kazama_affiliate_commissions(
    source,affiliate_user_id,referred_user_id,referral_id,amount_idr,
    topup_reference,topup_amount_idr,commission_rate_percent
  ) values (p_source,r.referrer_user_id,p_user_id,r.id,award,trim(p_reference_id),p_amount_idr,10.00)
  on conflict (source,topup_reference) where topup_reference is not null do nothing;
  if not found then return 0; end if;
  update public.kazama_affiliate_accounts set available_balance_idr=available_balance_idr+award
    where user_id=r.referrer_user_id and source=p_source;
  update public.kazama_affiliate_referrals set
    first_topup_idr=coalesce(first_topup_idr,p_amount_idr),
    first_topup_at=coalesce(first_topup_at,now()),
    commission_idr=coalesce(commission_idr,0)+award,
    status='qualified',qualified_at=coalesce(qualified_at,now())
    where id=r.id;
  return award;
end;
$$;

create or replace function public.kazama_affiliate_on_generation()
returns trigger language plpgsql security definer set search_path = '' as $affiliate$
begin
  -- Affiliate rewards are issued only from verified top-up settlement events.
  return new;
end;
$affiliate$;

create or replace function public.kazama_try_award_affiliate(p_referral_id uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  -- Prevent legacy generation-based 5% payouts; only verified top-ups award commission.
  return 0;
end;
$$;

create or replace function public.settle_casaku_payment(
  p_transaction_id text, p_amount_idr bigint, p_payload jsonb default '{}'::jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare v_order public.casaku_payment_orders%rowtype; v_balance bigint; v_credit bigint; v_role text;
begin
  v_role := coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role','');
  if v_role <> 'service_role' then raise exception 'forbidden'; end if;
  if p_transaction_id is null or length(trim(p_transaction_id))=0 then raise exception 'transaction_required'; end if;
  select * into v_order from public.casaku_payment_orders where transaction_id=p_transaction_id for update;
  if not found then raise exception 'payment_not_found'; end if;
  if v_order.status='paid' and v_order.credited_at is not null then
    select round(balance)::bigint into v_balance from public.profiles where id=v_order.user_id;
    return coalesce(v_balance,0)::integer;
  end if;
  if v_order.status<>'pending' then raise exception 'payment_not_pending'; end if;
  if p_amount_idr is null or p_amount_idr<>v_order.amount_idr then raise exception 'payment_amount_mismatch'; end if;
  v_credit := coalesce(v_order.credit_amount_idr, v_order.credits::bigint * 10);
  if v_credit is null or v_credit<=0 or v_credit>v_order.amount_idr then raise exception 'invalid_credit_amount'; end if;
  select round(balance)::bigint into v_balance from public.profiles where id=v_order.user_id for update;
  if not found then raise exception 'user_not_found'; end if;
  update public.profiles set balance=balance+v_credit,updated_at=now()
    where id=v_order.user_id returning round(balance)::bigint into v_balance;
  insert into public.rupiah_ledger(user_id,amount_idr,entry_type,reference_id,note)
    values(v_order.user_id,v_credit,'topup',v_order.transaction_id,'Isi saldo QRIS KAZAMA')
    on conflict(user_id,entry_type,reference_id) where reference_id is not null do nothing;
  update public.casaku_payment_orders set status='paid',credited_at=now(),webhook_payload=coalesce(p_payload,'{}'::jsonb)
    where id=v_order.id;
  perform public.kazama_affiliate_register_topup(v_order.user_id,coalesce(v_order.source,'website'),v_credit,v_order.transaction_id);
  return v_balance::integer;
end;
$$;

revoke all on function public.kazama_affiliate_register_topup(uuid,text,bigint,text) from public, anon, authenticated;
grant execute on function public.kazama_affiliate_register_topup(uuid,text,bigint,text) to service_role;
revoke all on function public.kazama_try_award_affiliate(uuid) from public, anon, authenticated;
grant execute on function public.kazama_try_award_affiliate(uuid) to service_role;
revoke all on function public.kazama_affiliate_request_withdrawal(uuid,text,bigint,text,text,text,text) from public, anon, authenticated;
grant execute on function public.kazama_affiliate_request_withdrawal(uuid,text,bigint,text,text,text,text) to service_role;
revoke all on function public.kazama_affiliate_review_withdrawal(uuid,text,text) from public, anon, authenticated;
grant execute on function public.kazama_affiliate_review_withdrawal(uuid,text,text) to service_role;
revoke all on function public.settle_casaku_payment(text,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.settle_casaku_payment(text,bigint,jsonb) to service_role;
