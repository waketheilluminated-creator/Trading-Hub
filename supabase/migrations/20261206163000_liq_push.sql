-- Device tokens and fired liquidation levels for the APNs watcher.
-- anon and authenticated get no grants and no policies. The service role is the only writer.
-- This file does not contain the service role key, the APNs key, or any vault secret value.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.device_tokens (
  install_id uuid primary key,
  token text not null,
  platform text not null,
  env text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_tokens_token_chk check (
    char_length(token) between 64 and 200
    and char_length(token) % 2 = 0
    and token ~ '^[0-9a-fA-F]+$'
  ),
  constraint device_tokens_platform_chk check (platform = 'ios'),
  constraint device_tokens_env_chk check (env in ('development', 'production'))
);

create unique index device_tokens_one_enabled_token
  on public.device_tokens (token)
  where enabled;

create index device_tokens_enabled_idx
  on public.device_tokens (env)
  where enabled;

create table public.fired_levels (
  id bigint generated always as identity primary key,
  scope text not null,
  symbol text not null,
  level_price double precision not null,
  side text not null,
  fired_at timestamptz not null default now(),
  constraint fired_levels_scope_chk check (
    scope = 'global'
    or scope ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ),
  constraint fired_levels_symbol_chk check (symbol ~ '^[A-Z0-9]{2,20}USDT$'),
  constraint fired_levels_price_chk check (level_price > 0 and level_price < 1000000000000),
  constraint fired_levels_side_chk check (side in ('long', 'short'))
);

create index fired_levels_symbol_idx
  on public.fired_levels (scope, symbol, fired_at desc);

create or replace function public.set_device_token_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

create trigger device_tokens_set_updated_at
  before update on public.device_tokens
  for each row
  execute function public.set_device_token_updated_at();

alter table public.device_tokens enable row level security;
alter table public.device_tokens force row level security;
alter table public.fired_levels enable row level security;
alter table public.fired_levels force row level security;

revoke all on table public.device_tokens from public, anon, authenticated;
revoke all on table public.fired_levels from public, anon, authenticated;
revoke all on sequence public.fired_levels_id_seq from public, anon, authenticated;
revoke all on function public.set_device_token_updated_at() from public, anon, authenticated;

grant select, insert, update, delete on table public.device_tokens to service_role;
grant select, insert, update, delete on table public.fired_levels to service_role;
grant usage, select on sequence public.fired_levels_id_seq to service_role;
grant execute on function public.set_device_token_updated_at() to service_role;

-- Reads vault secrets project_url and service_role_key. Insert those in the dashboard; do not put them here.
do $$
begin
  perform cron.unschedule('liq-push-every-minute');
exception
  when others then null;
end $$;

select cron.schedule(
  'liq-push-every-minute',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/liq-push',
    body := jsonb_build_object('time', now()),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    timeout_milliseconds := 15000
  ) as request_id;
  $$
);
