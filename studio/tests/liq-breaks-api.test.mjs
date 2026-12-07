import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handleLiqBreaksRequest } from "../lib/liq-breaks-http.ts";
import { createSupabaseBreakStore } from "../lib/liq-breaks-store.ts";

const SECRET = "service-role-test-key-value";

function env() {
  return {
    SUPABASE_URL: "https://project-ref.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: SECRET,
  };
}

test("GET returns the public break list with the default limit and no client key", async () => {
  const calls = [];
  const response = await handleLiqBreaksRequest(
    new Request("https://trading-hub.example/api/liq/breaks?symbol=btcusdt&since=1700000000000"),
    env(),
    async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json([{
        ts: "2026-12-07T08:30:00.000Z",
        symbol: "BTCUSDT",
        level_price: 48455,
        side: "short",
        direction: "sweep",
        trigger_price: 48300,
        kline_ts: "2026-12-07T08:30:00.000Z",
        nearest_short_price: 49000,
        nearest_short_intensity_usd: 10,
        nearest_long_price: null,
        nearest_long_intensity_usd: null,
      }]);
    },
  );
  assert.equal(response.status, 200);
  assert.equal(new Headers(response.headers).get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.breaks[0].symbol, "BTCUSDT");
  assert.equal(body.breaks[0].levelPrice, 48455);
  assert.equal(body.breaks[0].direction, "sweep");
  assert.equal(body.breaks[0].nearestShortPrice, 49000);
  assert.equal(body.breaks[0].nearestLongPrice, null);
  const href = calls[0].url;
  assert.match(href, /\/rest\/v1\/liq_breaks\?/);
  assert.match(href, /symbol=eq\.BTCUSDT/);
  assert.match(href, /limit=50/);
  assert.match(href, /order=ts\.desc/);
  assert.equal(href.includes(SECRET), false);
  const limited = [];
  await handleLiqBreaksRequest(
    new Request("https://trading-hub.example/api/liq/breaks?limit=20"),
    env(),
    async (url) => { limited.push(String(url)); return Response.json([]); },
  );
  assert.match(limited[0], /limit=20/);
  assert.doesNotMatch(limited[0], /symbol=eq/);
});

test("the break store writes with the service role, ignores duplicate keys, and hides upstream bodies", async () => {
  const calls = [];
  const store = createSupabaseBreakStore({ url: "https://project-ref.supabase.co", serviceRoleKey: SECRET }, async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("liq_breaks")) return Response.json([{ id: 1 }], { status: 201 });
    if (init?.method === "DELETE") return Response.json([{ id: 9 }], { status: 200 });
    return Response.json([{ id: 3, symbol: "BTCUSDT", as_of: "2026-12-07T08:30:00.000Z", mark_price: 1, prev_close: 1, trigger_price: 1, kline_ts: "2026-12-07T08:30:00.000Z", clusters: [], created_at: "2026-12-07T08:30:00.000Z" }], { status: 201 });
  });
  const row = {
    symbol: "BTCUSDT",
    levelPrice: 100,
    side: "long",
    direction: "up",
    triggerPrice: 101,
    klineTs: "2026-12-07T08:30:00.000Z",
    nearestShortPrice: null,
    nearestShortIntensityUsd: null,
    nearestLongPrice: null,
    nearestLongIntensityUsd: null,
    snapshotId: null,
  };
  assert.equal(await store.insertBreaks([row]), 1);
  assert.match(calls[0].url, /on_conflict=symbol,side,kline_ts,level_price/);
  assert.match(new Headers(calls[0].init.headers).get("prefer"), /ignore-duplicates/);
  assert.equal(new Headers(calls[0].init.headers).get("apikey"), SECRET);
  assert.equal(calls[0].url.includes(SECRET), false);
  await store.insertSnapshot({
    symbol: "BTCUSDT",
    asOf: row.klineTs,
    markPrice: 1,
    prevClose: 1,
    triggerPrice: 1,
    klineTs: row.klineTs,
    clusters: [],
  });
  assert.match(calls[1].url, /on_conflict=symbol,kline_ts/);
  assert.equal(await store.pruneSnapshots("2026-12-07T08:00:00.000Z"), 1);
  assert.match(calls[2].url, /kline_ts=lt\./);
  await assert.rejects(
    () => createSupabaseBreakStore({ url: "https://project-ref.supabase.co", serviceRoleKey: SECRET }, async () => new Response(JSON.stringify({ message: SECRET }), { status: 500 }))
      .insertBreaks([row]),
    (error) => error instanceof Error && error.message === "Break log storage request failed." && !error.message.includes(SECRET),
  );
});

test("the route is a Node GET handler and does not read a public env key", () => {
  const route = readFileSync(new URL("../app/api/liq/breaks/route.ts", import.meta.url), "utf8");
  const http = readFileSync(new URL("../lib/liq-breaks-http.ts", import.meta.url), "utf8");
  assert.match(route, /export const runtime = "nodejs"/);
  assert.match(route, /export const GET/);
  assert.doesNotMatch(route + http, /NEXT_PUBLIC_/);
  assert.doesNotMatch(route + http, /coinglass/i);
  assert.match(http, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(http, /SUPABASE_URL/);
});
