create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  before_value jsonb,
  after_value jsonb,
  description text,
  created_at timestamptz not null default now()
);

alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public;
revoke all on table public.admin_audit_log from anon;
revoke all on table public.admin_audit_log from authenticated;
grant select, insert on table public.admin_audit_log to service_role;

alter table public.model_price_settings
  add column if not exists updated_by uuid references auth.users(id) on delete set null;
alter table public.model_visibility_settings
  add column if not exists updated_by uuid references auth.users(id) on delete set null;
alter table public.model_display_name_settings
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

create index if not exists admin_audit_log_created_at_idx
  on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_admin_user_id_idx
  on public.admin_audit_log (admin_user_id, created_at desc);

create or replace function public.kazama_log_admin_change()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_admin uuid;
  v_action text;
  v_target_type text;
  v_target_id text;
  v_before jsonb;
  v_after jsonb;
  v_note text;
  v_balance_after bigint;
begin
  if tg_table_name = 'rupiah_ledger' then
    v_note := coalesce(new.note, '');
    v_admin := nullif(substring(v_note from '\[admin:([0-9a-fA-F-]{36})\]'), '')::uuid;
    if v_admin is null then
      return new;
    end if;
    v_action := case when new.entry_type = 'topup' then 'balance_topup' else 'balance_deduct' end;
    v_target_type := 'customer';
    v_target_id := new.user_id::text;
    select round(balance)::bigint into v_balance_after from public.profiles where id = new.user_id;
    v_before := jsonb_build_object('balance', v_balance_after - new.amount_idr);
    v_after := jsonb_build_object(
      'balance', v_balance_after,
      'amount_idr', new.amount_idr,
      'entry_type', new.entry_type,
      'reference_id', new.reference_id,
      'note', new.note
    );
  else
    v_admin := new.updated_by;
    if v_admin is null then
      return new;
    end if;
    v_target_type := 'model';
    v_target_id := new.model_id;
    v_before := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
    v_after := to_jsonb(new);
    v_action := case tg_table_name
      when 'model_price_settings' then 'model_price_updated'
      when 'model_visibility_settings' then 'model_visibility_updated'
      when 'model_display_name_settings' then 'model_display_name_updated'
      else 'model_setting_updated'
    end;
  end if;

  insert into public.admin_audit_log (
    admin_user_id, action, target_type, target_id, before_value, after_value, description
  ) values (
    v_admin, v_action, v_target_type, v_target_id, v_before, v_after, left(coalesce(v_note, v_action), 500)
  );

  return new;
end;
$function$;

drop trigger if exists kazama_admin_audit_ledger on public.rupiah_ledger;
create trigger kazama_admin_audit_ledger
after insert on public.rupiah_ledger
for each row execute function public.kazama_log_admin_change();

drop trigger if exists kazama_admin_audit_model_price on public.model_price_settings;
create trigger kazama_admin_audit_model_price
after insert or update on public.model_price_settings
for each row execute function public.kazama_log_admin_change();

drop trigger if exists kazama_admin_audit_model_visibility on public.model_visibility_settings;
create trigger kazama_admin_audit_model_visibility
after insert or update on public.model_visibility_settings
for each row execute function public.kazama_log_admin_change();

drop trigger if exists kazama_admin_audit_model_display_name on public.model_display_name_settings;
create trigger kazama_admin_audit_model_display_name
after insert or update on public.model_display_name_settings
for each row execute function public.kazama_log_admin_change();

revoke all on function public.kazama_log_admin_change() from public;
revoke all on function public.kazama_log_admin_change() from anon;
revoke all on function public.kazama_log_admin_change() from authenticated;
grant execute on function public.kazama_log_admin_change() to service_role;
