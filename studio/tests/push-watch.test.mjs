import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handleLiqPush, handleLiqPushRequest } from "../lib/push/watch.ts";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const TOKEN = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const SECRET = "service-role-test-key-value";

function env(overrides = {}) {
  return {
    SUPABASE_URL: "https://project-ref.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: SECRET,
    APNS_KEY_P8: PEM,
    APNS_KEY_ID: "ABC123DEFG",
    APNS_TEAM_ID: "228YD3D6YC",
    APNS_TOPIC: "com.wake.tradinghub",
    APNS_ENV: "development",
    LIQ_PUSH_SYMBOLS: "BTCUSDT",
    LIQ_PUSH_KEY_LEVELS_URL: "https://trading-hub-iota.vercel.app/api/key-levels",
    LIQ_PUSH_KLINES_URL: "https://trading-hub-iota.vercel.app/api/klines",
    ...overrides,
  };
}

function watchStore(tokens = [{ installId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", token: TOKEN, env: "development" }], fired = []) {
  const calls = { record: [], disabled: [], listed: 0 };
  return {
    calls,
    listEnabledTokens: async () => {
      calls.listed += 1;
      return tokens;
    },
    firedPrices: async () => fired,
    recordFire: async (row) => { calls.record.push(row); },
    disableToken: async (token) => { calls.disabled.push(token); },
  };
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function market(options = {}) {
  const calls = [];
  const apnsStatus = options.apnsStatus ?? 200;
  const apnsBody = options.apnsBody ?? {};
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.includes("/api/key-levels")) {
      const symbol = new URL(href).searchParams.get("symbol");
      if (options.failSymbol === symbol) return json(502, { error: "no" });
      const price = symbol === "ETHUSDT" ? 104 : 100;
      return json(200, {
        symbol,
        clusters: {
          long: { side: "long", price },
          short: null,
          longTop: [],
          shortTop: [],
        },
      });
    }
    if (href.includes("/api/klines")) {
      const symbol = new URL(href).searchParams.get("symbol");
      if (symbol === "ETHUSDT") return json(200, { candles: [{ close: 100, time: 1 }, { close: 105, time: 2 }] });
      return json(200, { candles: [{ close: 90, time: 1 }, { close: 101, time: 2 }] });
    }
    if (href.startsWith("https://api.sandbox.push.apple.com/") || href.startsWith("https://api.push.apple.com/")) {
      return json(apnsStatus, apnsBody);
    }
    throw new Error(`unexpected url ${href}`);
  };
  return { calls, fetchImpl };
}

function post(secret = SECRET) {
  return new Request("https://project-ref.supabase.co/functions/v1/liq-push", {
    method: "POST",
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
    body: JSON.stringify({ symbol: "EVILUSDT", time: "now" }),
  });
}

test("a wrong bearer does not fetch prices, write fires, or talk to APNs", async () => {
  const store = watchStore();
  const net = market();
  const response = await handleLiqPush(post("forged-bearer"), {
    source: env(),
    store,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal(response.status, 401);
  assert.equal(net.calls.length, 0);
  assert.equal(store.calls.listed, 0);
  assert.equal(store.calls.record.length, 0);
  assert.equal(store.calls.disabled.length, 0);
  assert.equal((await response.text()).includes(SECRET), false);
  assert.equal((await handleLiqPush(post(""), { source: env(), store, fetchImpl: net.fetchImpl })).status, 401);
  assert.equal(net.calls.length, 0);
});

test("a bad signing key and a missing topic do not call the network", async () => {
  const store = watchStore();
  const net = market();
  const badKey = await handleLiqPush(post(), {
    source: env({ APNS_KEY_P8: "not-a-key" }),
    store,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal(badKey.status, 503);
  const missing = await handleLiqPush(post(), {
    source: env({ APNS_TOPIC: "" }),
    store,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal(missing.status, 503);
  assert.equal(net.calls.length, 0);
  assert.equal(store.calls.record.length, 0);
  const text = await badKey.text();
  assert.equal(text.includes(PEM), false);
  assert.equal(text.includes(SECRET), false);
});

test("the first cross sends one sandbox push and a repeat does not send again", async () => {
  const store = watchStore();
  const net = market();
  const response = await handleLiqPush(post(), {
    source: env(),
    store,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.fired, 1);
  assert.equal(body.sent, 1);
  assert.equal(body.disabled, 0);
  assert.equal(store.calls.record.length, 1);
  assert.equal(store.calls.record[0].scope, "global");
  assert.equal(store.calls.record[0].symbol, "BTCUSDT");
  assert.equal(store.calls.record[0].price, 100);
  assert.equal(store.calls.record[0].side, "long");
  const apns = net.calls.filter((call) => call.url.includes("push.apple.com"));
  assert.equal(apns.length, 1);
  assert.equal(apns[0].url, `https://api.sandbox.push.apple.com/3/device/${TOKEN}`);
  assert.equal(new Headers(apns[0].init.headers).get("apns-topic"), "com.wake.tradinghub");
  const payload = JSON.parse(apns[0].init.body);
  assert.equal(JSON.stringify(payload).includes(TOKEN), false);
  assert.match(payload.aps.alert.body, /BTCUSDT/);
  assert.equal(net.calls.some((call) => call.url.includes("EVILUSDT")), false);

  const againNet = market();
  const againStore = watchStore(undefined, [100]);
  const again = await handleLiqPush(post(), {
    source: env(),
    store: againStore,
    fetchImpl: againNet.fetchImpl,
    nowSeconds: () => 1_700_000_100,
  });
  assert.equal((await again.json()).fired, 0);
  assert.equal(againNet.calls.filter((call) => call.url.includes("push.apple.com")).length, 0);
  assert.equal(againStore.calls.record.length, 0);
});

test("a new level is eligible, 410 and BadDeviceToken disable only that token, and production skips sandbox tokens", async () => {
  const fresh = watchStore([{ installId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", token: TOKEN, env: "development" }], [100]);
  const freshNet = market();
  const fired = await handleLiqPush(post(), {
    source: env({ LIQ_PUSH_SYMBOLS: "ETHUSDT" }),
    store: fresh,
    fetchImpl: freshNet.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal((await fired.json()).fired, 1);
  assert.equal(fresh.calls.record[0].price, 104);

  const gone = watchStore([
    { installId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", token: TOKEN, env: "development" },
    { installId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff", token: OTHER, env: "development" },
  ]);
  const goneNet = market({ apnsStatus: 410, apnsBody: { reason: "Unregistered" } });
  const removed = await handleLiqPush(post(), {
    source: env(),
    store: gone,
    fetchImpl: goneNet.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal((await removed.json()).disabled, 2);
  assert.deepEqual(gone.calls.disabled.sort(), [OTHER, TOKEN].sort());

  const bad = watchStore();
  const badNet = market({ apnsStatus: 400, apnsBody: { reason: "BadDeviceToken" } });
  await handleLiqPush(post(), { source: env(), store: bad, fetchImpl: badNet.fetchImpl, nowSeconds: () => 1 });
  assert.deepEqual(bad.calls.disabled, [TOKEN]);

  const kept = watchStore();
  const keptNet = market({ apnsStatus: 403, apnsBody: { reason: "InvalidProviderToken" } });
  await handleLiqPush(post(), { source: env(), store: kept, fetchImpl: keptNet.fetchImpl, nowSeconds: () => 1 });
  assert.deepEqual(kept.calls.disabled, []);

  const prod = watchStore([
    { installId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", token: TOKEN, env: "development" },
    { installId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff", token: OTHER, env: "production" },
  ]);
  const prodNet = market();
  await handleLiqPush(post(), {
    source: env({ APNS_ENV: "production" }),
    store: prod,
    fetchImpl: prodNet.fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  const pushes = prodNet.calls.filter((call) => call.url.includes("push.apple.com"));
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].url, `https://api.push.apple.com/3/device/${OTHER}`);
});

test("the request wrapper refuses a forged bearer before using the service role against the network", async () => {
  let fetches = 0;
  const response = await handleLiqPushRequest(post("nope"), env(), async () => {
    fetches += 1;
    throw new Error("network");
  });
  assert.equal(response.status, 401);
  assert.equal(fetches, 0);
  const text = await response.text();
  assert.equal(text.includes(SECRET), false);
  assert.equal(text.includes("BEGIN PRIVATE"), false);
});

test("migration and docs keep RLS closed, schedule the watcher, and name the secrets", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261206163000_liq_push.sql", import.meta.url), "utf8");
  const doc = readFileSync(new URL("../docs/push.md", import.meta.url), "utf8");
  const config = readFileSync(new URL("../../supabase/config.toml", import.meta.url), "utf8");
  assert.match(sql, /create table public\.device_tokens/i);
  assert.match(sql, /create table public\.fired_levels/i);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /force row level security/);
  assert.match(sql, /revoke all on table public\.device_tokens from public, anon, authenticated/i);
  assert.match(sql, /revoke all on table public\.fired_levels from public, anon, authenticated/i);
  assert.match(sql, /grant select, insert, update, delete on table public\.device_tokens to service_role/i);
  assert.doesNotMatch(sql, /create policy/i);
  assert.doesNotMatch(sql, /to anon/i);
  assert.match(sql, /liq-push-every-minute/);
  assert.match(sql, /\* \* \* \* \*/);
  assert.match(sql, /vault\.decrypted_secrets/);
  assert.match(sql, /functions\/v1\/liq-push/);
  assert.doesNotMatch(sql, /BEGIN PRIVATE|service_role ey|eyJ/);
  assert.match(config, /verify_jwt\s*=\s*false/);
  assert.match(doc, /sb_secret_/);
  assert.match(doc, /secretsEqual/);
  for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "APNS_KEY_P8", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_TOPIC", "APNS_ENV", "LIQ_PUSH_SYMBOLS"]) {
    assert.match(doc, new RegExp(name));
  }
  assert.match(doc, /228YD3D6YC/);
  assert.match(doc, /com\.wake\.tradinghub/);
  assert.match(doc, /aps-environment/);
  assert.match(doc, /handlePushRegister/);
  assert.match(doc, /Push Notifications/);
  assert.doesNotMatch(doc, /BEGIN PRIVATE KEY/);
});
