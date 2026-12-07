# Liquidation break log

The minute job records when price breaks a liquidation cluster, including a cluster that `/api/key-levels` has already dropped because the level was swept. The same pass feeds the APNs first-touch alerts. Break rows are a log. Pushes still fire once per level.

Trust boundary: `handleLiqPush` in `studio/lib/push/watch.ts` compares the bearer to `SUPABASE_SERVICE_ROLE_KEY` in constant time before any market fetch, snapshot write, break insert, or APNs call. `studio/lib/liq-breaks-store.ts` is the only writer of `liq_break_snapshots` and `liq_breaks`, and it sends the service role key only as a header to the Supabase origin. `GET /api/liq/breaks` (`studio/lib/liq-breaks-http.ts`) validates `symbol`, `since`, and `limit` before it calls PostgREST, and it uses the server `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only. A caller bearer is ignored. Tables have row level security enabled and forced, with no policies. `anon` and `authenticated` have no grants. There is no `SECURITY DEFINER`.

## What a minute does

`LIQ_BREAK_SYMBOLS` defaults to `BTCUSDT,PENGUUSDT,ANTUSDT` and is parsed like `LIQ_PUSH_SYMBOLS`. `LIQ_PUSH_SYMBOLS` keeps its own default. The job fetches `/api/key-levels` and Bybit 1m klines once per symbol in the union of the two lists. `LIQ_LOOKBACK_MINUTES` defaults to 15 (1 to 180).

Each run stores that minute's chart liquidation levels in `liq_break_snapshots`. The set is `selectDisplayedLiqLevels` in `studio/lib/key-levels.ts`, the same function the key-levels model and `parseKeyLevelsSnapshot` use for the studio ladder and the mobile key-level lines. A level is included when its intensity is positive, it sits on the correct side of the mark, and it is within 8% of the mark. Prices within 0.2% on the same side collapse to the stronger one. The payload is capped at 60 levels per symbol (`LIQ_DISPLAY_LEVEL_CAP`). 0.5% bins inside that 8% window are at most 32 levels; if the cap ever binds, the levels farthest from the mark are dropped. There is no extra USD cutoff and no top-three cutoff. The raw key-levels arrays are read only up to 200 entries before that selection.

Candidate levels are the union of every snapshot still inside the window and the current response, deduped at 0.2%. Each level keeps the last time it was seen, its side, and its `intensityUsd`. The job then checks every 1m candle since the last stored `kline_ts`. A hit is a close-to-close cross (`up` or `down`), a wick that trades through the level and closes back (`sweep`), or a touch that does not pass the level (`touch`). A level that vanished after it was swept still counts while it remains inside the window. A level last seen more than the lookback ago does not.

The nearest short above the trigger and the nearest long below come from the last snapshot taken before the breaking candle. Those prices and intensities are copied onto `liq_breaks`. The idempotency key is `(symbol, side, kline_ts, level_price)`, so scanning the same candle again does not add a second row.

Every logged break is not a push. The job already notified on every level it logged, and that set used to be only the biggest clusters. Logging the full chart set would notify on the smaller bins. With `LIQ_PUSH_MIN_USD` unset, a level pushes only when its intensity is at least the third-largest cluster on the same side in the lookback union (the previous top three; if fewer than three exist, the smallest of those still pushes). Set `LIQ_PUSH_MIN_USD` to replace that rank with an absolute USD floor. `0` pushes every logged level. `LIQ_PUSH_SYMBOLS` is unchanged, and APNs still uses `fired_levels`: the first touch within 0.2% pushes once, and a later re-cross does not. A failed push does not remove the break row. Logging and snapshots still run when APNs is not configured.

After the pass, snapshots with `kline_ts` older than the lookback are deleted. Anything 16 minutes old is removed when the window is 15. Break rows are not deleted. `snapshot_id` is nullable with `ON DELETE SET NULL`.

The open mobile chart keeps the same 15-minute memory of levels (`th-mobile-liq-cluster-seen`) so a local alert can still fire after the cluster disappears. That check does not move the chart.

## Read API

`GET /api/liq/breaks` runs on the Node runtime.

| Param | Rule |
| --- | --- |
| `symbol` | optional `^[A-Z0-9]{2,20}USDT$` |
| `since` | optional ISO-8601 UTC or unix milliseconds |
| `limit` | optional integer 1–200, default 50 |

Anything else is `400` and does not call the database. Missing server env is `503` and does not call the network. Other methods are `405`. Error bodies do not contain secrets.

## Database and deploy

Apply `supabase/migrations/20261207100000_liq_breaks.sql` on the Supabase project. Do not put the service role key in the migration.

Redeploy the edge function as one bundle so the snapshot pass ships with the watcher:

```bash
supabase functions deploy liq-push
```

`supabase/config.toml` sets `[functions.liq-push] verify_jwt = false` because the injected service role key is an `sb_secret_` key the gateway will not accept as a JWT. The function still rejects every other bearer.

Optional edge secrets, in addition to the push secrets in `studio/docs/push.md`:

| Name | Value |
| --- | --- |
| `LIQ_BREAK_SYMBOLS` | comma list. Default `BTCUSDT,PENGUUSDT,ANTUSDT` |
| `LIQ_LOOKBACK_MINUTES` | default `15` |
| `LIQ_PUSH_MIN_USD` | optional absolute push floor in USD. Unset keeps the top-three intensity rule. `0` pushes every logged level |

No CoinGlass scrape is involved. Market data is the existing `/api/key-levels` and `/api/klines` routes.
