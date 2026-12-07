# Liquidation level pushes (APNs)

The iOS shell can receive a liquidation-level alert when the app is closed. The phone registers a device token. A Supabase Edge Function runs every minute, watches the default symbols, and sends one APNs alert the first time price touches a liquidation cluster. The same 0.2% match used by the open page decides that a later quote is still the same level. A price outside that band is a new level and can fire.

Trust boundary: `studio/lib/push/register.ts` (`handlePushRegister` and `handlePushUnregister`) checks the method, content type, body size, install id, token, platform, and env, then applies the per-instance rate limit, and only then calls Supabase. A rejected request does not write. `studio/lib/push/store.ts` is the only module that sends `SUPABASE_SERVICE_ROLE_KEY`, and it sends that key only as a header to the Supabase origin. `handleLiqPush` in `studio/lib/push/watch.ts` refuses any bearer other than that service role key before it fetches prices or contacts Apple. Tables `device_tokens` and `fired_levels` have row level security enabled and forced, with no policies. `anon` and `authenticated` have no grants.

The web page stores `th-push-server-active` after a successful registration. While that flag is on, a liquidation-level hit is still recorded locally but the local notification is skipped. Drawing alerts stay local. Turning the liquidation switch off calls `POST /api/push/unregister`, which sets `enabled = false` for that install.

## Vercel environment

Set these on the Trading Hub project. Do not use a `NEXT_PUBLIC_` name. The browser bundle must not receive the service role key.

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` (origin only) |
| `SUPABASE_SERVICE_ROLE_KEY` | service role key from Project Settings → API |

`POST /api/push/register` accepts `{ installId, token, platform: "ios", env: "development" \| "production" }`. The token is hex, 64 to 200 characters, even length. The install id is a UUID created once per install and kept in localStorage. `POST /api/push/unregister` accepts `{ installId }` and disables that row. Both routes return `503` when the env above is missing or the URL is not a Supabase origin, and they do not call the network in that case.

## Supabase database

Apply `supabase/migrations/20261206163000_liq_push.sql`. It creates the two tables, enables `pg_cron` and `pg_net`, and schedules `liq-push-every-minute`. If the extension statements fail, enable **pg_cron** and **pg_net** in the Dashboard first, then run the migration again.

The schedule reads two Vault secrets. Create them in the SQL editor after the migration. Use the real project URL and the service role key. Do not commit either value.

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<service-role-key>', 'service_role_key');
```

The cron job POSTs to `{project_url}/functions/v1/liq-push` with `Authorization: Bearer <service_role_key>` and a 15 second timeout.

## Edge function secrets

Deploy `supabase/functions/liq-push` as one bundle (`supabase functions deploy liq-push`). `supabase/config.toml` sets `verify_jwt = false`. The platform-injected `SUPABASE_SERVICE_ROLE_KEY` is an `sb_secret_` key, and the gateway rejects that bearer as a JWT when verification is on. The function still compares the bearer to `SUPABASE_SERVICE_ROLE_KEY` in constant time (`secretsEqual` in `studio/lib/push/watch.ts`). An anon key is not enough.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected into Edge Functions. Set the rest under Edge Function secrets:

| Name | Value |
| --- | --- |
| `APNS_KEY_P8` | contents of the APNs auth key (`.p8`). Newlines may be escaped as `\n`. |
| `APNS_KEY_ID` | 10-character Key ID from the Apple key |
| `APNS_TEAM_ID` | `228YD3D6YC` |
| `APNS_TOPIC` | `com.wake.tradinghub` |
| `APNS_ENV` | `development` or `production`. Must match the token's `aps-environment`. |
| `LIQ_PUSH_SYMBOLS` | optional comma list. Default: `BTCUSDT,ETHUSDT,SOLUSDT,PYTHUSDT,ZECUSDT` |
| `LIQ_PUSH_MIN_USD` | optional. Unset pushes only levels at least as large as the third-biggest cluster on that side. `0` pushes every logged chart level. See `studio/docs/liq-breaks.md`. |
| `LIQ_PUSH_KEY_LEVELS_URL` | optional. Default `https://trading-hub-iota.vercel.app/api/key-levels` |
| `LIQ_PUSH_KLINES_URL` | optional. Default `https://trading-hub-iota.vercel.app/api/klines` |

Each minute the function loads the last two 1-minute Bybit closes for each symbol and the liquidation clusters from `/api/key-levels`. The push itself is Apple's HTTP/2 API. The Edge runtime's `fetch` negotiates HTTP/2 to `api.sandbox.push.apple.com` or `api.push.apple.com`. Do not put an HTTP/1.1-only proxy in front of that call. A cross from the previous close through a cluster price fires once, and only when the level meets the intensity floor in `studio/docs/liq-breaks.md`. The fired price is stored in `fired_levels` with `scope = 'global'`. The next minute will not fire a price within 0.2% of a stored price. Apple `410` or `400` with `BadDeviceToken` sets that device row to `enabled = false`.

`APNS_ENV=development` sends only `development` tokens to `api.sandbox.push.apple.com`. `production` sends only `production` tokens to `api.push.apple.com`.

```bash
supabase secrets set \
  APNS_KEY_P8="$(cat AuthKey.p8)" \
  APNS_KEY_ID="<key id>" \
  APNS_TEAM_ID=228YD3D6YC \
  APNS_TOPIC=com.wake.tradinghub \
  APNS_ENV=development
supabase functions deploy liq-push
```

Run that from a machine that already has the Supabase CLI linked to the project. Do not commit `AuthKey.p8`.

## Mac rebuild

The checked-in app is unsigned (`DEVELOPMENT_TEAM` is unset) and is codesigned on a Mac. Push does not work with a wildcard profile. The App ID has to be the explicit id `com.wake.tradinghub`, and the profile has to include Push Notifications.

1. In the Apple Developer account, open Identifiers → `com.wake.tradinghub`. Enable the Push Notifications capability and save. If the id does not exist yet, register it as an explicit App ID with that bundle id, then enable Push.
2. Keys → create an Apple Push Notifications service key. Download the `.p8` once. The Key ID is `APNS_KEY_ID`. The team id is `228YD3D6YC`. This file is `APNS_KEY_P8`. It stays out of the repo.
3. Profiles → create an **iOS App Development** profile for the explicit App ID `com.wake.tradinghub` (Push is included because the App ID has it). A wildcard profile cannot carry Push. Download the profile and install it (double-click, or copy it to `~/Library/MobileDevice/Provisioning Profiles/`).
4. On the Mac, from `studio/`, with Node.js 24 or newer:

```bash
npm i
npx cap sync ios
```

5. Open `ios/App/App.xcodeproj`. The App target's `CODE_SIGN_ENTITLEMENTS` is `App/App.entitlements`. That file sets `aps-environment` to `development`. Leave `App.entitlements.production` out of the target.
6. Signing & Capabilities: add **Push Notifications** if Xcode has not picked up the entitlements file. Do not commit a Team ID. For a manual codesign, leave the team unset in the committed project and sign after the build:

```bash
codesign --force --sign "Apple Development: <Your Name>" \
  --entitlements ios/App/App/App.entitlements \
  --generate-entitlement-der \
  path/to/App.app
codesign -d --entitlements :- path/to/App.app
```

The displayed entitlements must include `aps-environment` = `development`. Signing without that file produces a build that cannot register for remote notifications.

7. Install on a physical iPhone that is in the development profile. The Simulator does not receive APNs. Deploy this web revision to Vercel first: the shell loads `https://trading-hub-iota.vercel.app/mobile`, and the registration call lives in that page.
8. First launch, with liquidation alerts left on, asks for notification permission and POSTs the token to `/api/push/register`.

### Production later

1. Set `aps-environment` in `App.entitlements` to `production` (the same string is in `App.entitlements.production`).
2. Set `PUSH_CLIENT_ENV` in `studio/lib/push/client.ts` to `"production"`.
3. Set the Edge secret `APNS_ENV=production` and redeploy `liq-push`.
4. Archive with an App Store or ad-hoc profile for the same explicit App ID, and pass the production entitlements to `codesign`.

A development token sent to production APNs comes back as `BadDeviceToken`. The watcher disables that row.
