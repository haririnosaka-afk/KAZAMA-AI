create table if not exists public.telegram_webhook_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);

create index if not exists telegram_webhook_updates_received_at_idx
  on public.telegram_webhook_updates (received_at);

alter table public.telegram_webhook_updates enable row level security;
revoke all on table public.telegram_webhook_updates from anon, authenticated;
grant all on table public.telegram_webhook_updates to service_role;

comment on table public.telegram_webhook_updates is
  'Persistent Telegram webhook update deduplication. Rows are pruned by the webhook after 30 days.';
