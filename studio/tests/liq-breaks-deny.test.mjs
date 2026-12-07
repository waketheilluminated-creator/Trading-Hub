import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handleLiqBreaksRequest } from "../lib/liq-breaks-http.ts";
import { handleLiqPush } from "../lib/push/watch.ts";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const SECRET = "service-role-test-key-value";
const ANON = "anon-key-not-the-service-role";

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
    LIQ_BREAK_SYMBOLS: "BTCUSDT",
    LIQ_PUSH_KEY_LEVELS_URL: "https://trading-hub-iota.vercel.app/api/key-levels",
    LIQ_PUSH_KLINES_URL: "https://trading-hub-iota.vercel.app/api/klines",
    ...overrides,
  };
}

function breaksStore() {
  const calls = { list: 0, snap: 0, rows: 0, prune: 0 };
  return {
    calls,
    listSnapshots: async () => { calls.list += 1; return []; },
    insertSnapshot: async () => { calls.snap += 1; return { id: 1, inserted: true }; },
    insertBreaks: async () => { calls.rows += 1; return 0; },
    pruneSnapshots: async () => { calls.prune += 1; return 0; },
  };
}

function watchStore() {
  const calls = { listed: 0, record: 0 };
  return {
    calls,
    listEnabledTokens: async () => { calls.listed += 1; return []; },
    firedPrices: async () => [],
    recordFire: async () => { calls.record += 1; },
    disableToken: async () => {},
  };
}

function post(secret) {
  return new Request("https://project-ref.supabase.co/functions/v1/liq-push", {
    method: "POST",
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
    body: "{}",
  });
}

test("a wrong or missing bearer does not fetch markets, write the break log, or call APNs", async () => {
  const breaks = breaksStore();
  const store = watchStore();
  let fetches = 0;
  const fetchImpl = async () => { fetches += 1; throw new Error(SECRET); };
  const wrong = await handleLiqPush(post("forged-bearer-value"), {
    source: env(),
    store,
    breaks,
    fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal(wrong.status, 401);
  const missing = await handleLiqPush(post(""), {
    source: env(),
    store,
    breaks,
    fetchImpl,
    nowSeconds: () => 1_700_000_000,
  });
  assert.equal(missing.status, 401);
  assert.equal(fetches, 0);
  assert.equal(breaks.calls.list, 0);
  assert.equal(breaks.calls.snap, 0);
  assert.equal(breaks.calls.rows, 0);
  assert.equal(breaks.calls.prune, 0);
  assert.equal(store.calls.listed, 0);
  assert.equal(store.calls.record, 0);
  const wrongText = await wrong.text();
  const missingText = await missing.text();
  assert.equal(wrongText.includes(SECRET), false);
  assert.equal(wrongText.includes(PEM), false);
  assert.equal(missingText.includes(SECRET), false);
});

test("anon and a fake service role are not granted read on the break tables", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261207100000_liq_breaks.sql", import.meta.url), "utf8");
  for (const table of ["liq_break_snapshots", "liq_breaks"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${table} force row level security`, "i"));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant select, insert, update, delete on table public\\.${table} to service_role`, "i"));
  }
  assert.match(sql, /on delete set null/i);
  assert.match(sql, /unique \(symbol, side, kline_ts, level_price\)/i);
  assert.match(sql, /symbol, ts desc/i);
  assert.doesNotMatch(sql, /create policy/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.doesNotMatch(sql, /grant [^;]* to anon/i);
  assert.doesNotMatch(sql, /grant [^;]* to authenticated/i);
  assert.doesNotMatch(sql, /to public/i);
  assert.doesNotMatch(sql, /BEGIN PRIVATE|service_role ey|eyJ|sb_secret_/);
  assert.match(sql, /symbol ~ '\^\[A-Z0-9\]\{2,20\}USDT\$'/);
});

test("a GET validation failure does not touch the database and the body has no secrets", async () => {
  let fetches = 0;
  const fetchImpl = async () => { fetches += 1; throw new Error(SECRET); };
  const cases = [
    "https://trading-hub.example/api/liq/breaks?symbol=btc",
    "https://trading-hub.example/api/liq/breaks?symbol=../ETH",
    "https://trading-hub.example/api/liq/breaks?limit=0",
    "https://trading-hub.example/api/liq/breaks?limit=201",
    "https://trading-hub.example/api/liq/breaks?limit=nope",
    "https://trading-hub.example/api/liq/breaks?since=yesterday",
  ];
  for (const url of cases) {
    const response = await handleLiqBreaksRequest(new Request(url), env(), fetchImpl);
    assert.equal(response.status, 400, url);
    const text = await response.text();
    assert.equal(text.includes(SECRET), false, text);
    assert.equal(text.includes(ANON), false);
  }
  const posted = await handleLiqBreaksRequest(new Request("https://trading-hub.example/api/liq/breaks", { method: "POST" }), env(), fetchImpl);
  assert.equal(posted.status, 405);
  assert.equal(fetches, 0);
});

test("missing server env does not call the network, and a caller bearer is not the PostgREST key", async () => {
  let fetches = 0;
  const denied = await handleLiqBreaksRequest(
    new Request("https://trading-hub.example/api/liq/breaks?symbol=BTCUSDT", { headers: { authorization: `Bearer ${ANON}` } }),
    { SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" },
    async () => { fetches += 1; throw new Error("network"); },
  );
  assert.equal(denied.status, 503);
  assert.equal(fetches, 0);
  assert.equal((await denied.text()).includes(SECRET), false);

  const calls = [];
  const ok = await handleLiqBreaksRequest(
    new Request("https://trading-hub.example/api/liq/breaks?symbol=BTCUSDT&limit=10", { headers: { authorization: `Bearer ${ANON}`, apikey: ANON } }),
    env(),
    async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    },
  );
  assert.equal(ok.status, 200);
  assert.equal(calls.length, 1);
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get("apikey"), SECRET);
  assert.equal(headers.get("authorization"), `Bearer ${SECRET}`);
  assert.equal(calls[0].url.includes(ANON), false);
  assert.equal(calls[0].url.includes("liq_breaks"), true);
  const leaked = await handleLiqBreaksRequest(
    new Request("https://trading-hub.example/api/liq/breaks"),
    env(),
    async () => new Response(JSON.stringify({ message: SECRET, key: ANON }), { status: 500 }),
  );
  assert.equal(leaked.status, 502);
  const leakedText = await leaked.text();
  assert.equal(leakedText.includes(SECRET), false);
  assert.equal(leakedText.includes(ANON), false);
});
