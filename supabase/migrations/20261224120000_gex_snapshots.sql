-- Daily GEX snapshots for /gex historical replay.
-- anon and authenticated get no grants and no policies. The service role is the only reader and writer.
-- This file does not contain the service role key or any vault secret value.

create table public.gex_snapshots (
  id bigint generated always as identity primary key,
  symbol text not null,
  captured_at timestamptz not null,
  slot text not null,
  source_asof text not null default '',
  spot double precision not null,
  summary jsonb not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  constraint gex_snapshots_symbol_chk check (symbol ~ '^[A-Z]{1,6}$'),
  constraint gex_snapshots_slot_chk check (slot in ('open', 'midday', 'close', 'adhoc')),
  constraint gex_snapshots_spot_chk check (spot > 0 and spot < 1000000000000),
  constraint gex_snapshots_summary_chk check (jsonb_typeof(summary) = 'object'),
  constraint gex_snapshots_payload_chk check (jsonb_typeof(payload) = 'object')
);

create index gex_snapshots_symbol_captured_idx
  on public.gex_snapshots (symbol, captured_at desc);

alter table public.gex_snapshots enable row level security;
alter table public.gex_snapshots force row level security;

revoke all on table public.gex_snapshots from public, anon, authenticated;
revoke all on sequence public.gex_snapshots_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.gex_snapshots to service_role;
grant usage, select on sequence public.gex_snapshots_id_seq to service_role;
