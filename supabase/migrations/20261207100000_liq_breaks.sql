-- Minute snapshots of liquidation clusters and the breaks detected against them.
-- anon and authenticated get no grants and no policies. The service role is the only reader and writer.
-- Break rows are kept. Snapshots older than the lookback window are deleted by liq-push, and the
-- snapshot foreign key is cleared so the copied level and nearest prices remain.
-- This file does not contain the service role key or any vault secret value.

create table public.liq_break_snapshots (
  id bigint generated always as identity primary key,
  symbol text not null,
  as_of timestamptz not null,
  mark_price double precision not null,
  prev_close double precision not null,
  trigger_price double precision not null,
  kline_ts timestamptz not null,
  clusters jsonb not null,
  created_at timestamptz not null default now(),
  constraint liq_break_snapshots_symbol_chk check (symbol ~ '^[A-Z0-9]{2,20}USDT$'),
  constraint liq_break_snapshots_mark_chk check (mark_price > 0 and mark_price < 1000000000000),
  constraint liq_break_snapshots_prev_chk check (prev_close > 0 and prev_close < 1000000000000),
  constraint liq_break_snapshots_trigger_chk check (trigger_price > 0 and trigger_price < 1000000000000),
  constraint liq_break_snapshots_clusters_chk check (jsonb_typeof(clusters) = 'array'),
  constraint liq_break_snapshots_symbol_kline_uq unique (symbol, kline_ts)
);

create index liq_break_snapshots_symbol_kline_idx
  on public.liq_break_snapshots (symbol, kline_ts desc);

create table public.liq_breaks (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  symbol text not null,
  level_price double precision not null,
  side text not null,
  direction text not null,
  trigger_price double precision not null,
  kline_ts timestamptz not null,
  nearest_short_price double precision,
  nearest_short_intensity_usd double precision,
  nearest_long_price double precision,
  nearest_long_intensity_usd double precision,
  snapshot_id bigint references public.liq_break_snapshots (id) on delete set null,
  constraint liq_breaks_symbol_chk check (symbol ~ '^[A-Z0-9]{2,20}USDT$'),
  constraint liq_breaks_level_chk check (level_price > 0 and level_price < 1000000000000),
  constraint liq_breaks_side_chk check (side in ('long', 'short')),
  constraint liq_breaks_direction_chk check (direction in ('up', 'down', 'touch', 'sweep')),
  constraint liq_breaks_trigger_chk check (trigger_price > 0 and trigger_price < 1000000000000),
  constraint liq_breaks_short_price_chk check (nearest_short_price is null or (nearest_short_price > 0 and nearest_short_price < 1000000000000)),
  constraint liq_breaks_long_price_chk check (nearest_long_price is null or (nearest_long_price > 0 and nearest_long_price < 1000000000000)),
  constraint liq_breaks_short_usd_chk check (nearest_short_intensity_usd is null or nearest_short_intensity_usd >= 0),
  constraint liq_breaks_long_usd_chk check (nearest_long_intensity_usd is null or nearest_long_intensity_usd >= 0),
  constraint liq_breaks_idem_uq unique (symbol, side, kline_ts, level_price)
);

create index liq_breaks_symbol_ts_idx
  on public.liq_breaks (symbol, ts desc);

alter table public.liq_break_snapshots enable row level security;
alter table public.liq_break_snapshots force row level security;
alter table public.liq_breaks enable row level security;
alter table public.liq_breaks force row level security;

revoke all on table public.liq_break_snapshots from public, anon, authenticated;
revoke all on table public.liq_breaks from public, anon, authenticated;
revoke all on sequence public.liq_break_snapshots_id_seq from public, anon, authenticated;
revoke all on sequence public.liq_breaks_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.liq_break_snapshots to service_role;
grant select, insert, update, delete on table public.liq_breaks to service_role;
grant usage, select on sequence public.liq_break_snapshots_id_seq to service_role;
grant usage, select on sequence public.liq_breaks_id_seq to service_role;
