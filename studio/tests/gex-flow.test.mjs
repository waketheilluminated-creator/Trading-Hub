import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseOccSymbol } from "../lib/gex/occ.ts";
import {
  CONTRACT_MULTIPLIER,
  GEX_MOVE,
  blackScholesGamma,
  computeGexPayload,
  contractGex,
  expiryBucketIds,
  findGammaFlip,
} from "../lib/gex/calc.ts";
import { CBOE_OPTIONS_HOST, cboeChainUrl, parseGexQuery, parseGexSymbol } from "../lib/gex/symbol.ts";
import { clearGexCache, gexApiResponse } from "../lib/gex/http.ts";
import { evaluateEtSnapshotWindow } from "../lib/gex/et-window.ts";
import { snapshotsApiResponse } from "../lib/gex/snapshots-http.ts";
import { YAHOO_CHART_HOST, parseGexCandleQuery, yahooChartUrl, yahooSymbolFor } from "../lib/gex/candles.ts";
import { candlesApiResponse, clearGexCandleCache } from "../lib/gex/candles-http.ts";

const NOW_ET_OPEN = Date.parse("2026-12-24T14:45:00.000Z"); // 09:45 EST
const SECRET = "service-role-test-key-value";
const SNAPSHOT_SECRET = "gex-snapshot-secret-value";

function occ(root, yymmdd, cp, strike) {
  return `${root}${yymmdd}${cp}${String(Math.round(strike * 1000)).padStart(8, "0")}`;
}

function chain(overrides = {}) {
  const spot = overrides.spot ?? 100;
  const options = overrides.options ?? [
    { option: occ("SPY", "261224", "C", 100), gamma: 0.05, open_interest: 1000, volume: 10, iv: 0.2 },
    { option: occ("SPY", "261224", "P", 100), gamma: 0.04, open_interest: 800, volume: 8, iv: 0.22 },
    { option: occ("SPY", "261224", "C", 105), gamma: 0.03, open_interest: 2000, volume: 20, iv: 0.21 },
    { option: occ("SPY", "261224", "P", 95), gamma: 0.035, open_interest: 1500, volume: 15, iv: 0.23 },
    { option: occ("SPY", "261225", "C", 100), gamma: 0.02, open_interest: 400, volume: 4, iv: 0.19 },
    { option: occ("SPY", "261225", "P", 100), gamma: 0.02, open_interest: 300, volume: 3, iv: 0.19 },
    { option: occ("SPY", "261226", "C", 100), gamma: 0.015, open_interest: 200, volume: 2, iv: 0.19 },
    { option: occ("SPY", "261226", "P", 100), gamma: 0.015, open_interest: 180, volume: 2, iv: 0.19 },
    { option: occ("SPY", "270130", "C", 110), gamma: 0.01, open_interest: 500, volume: 5, iv: 0.25 },
    { option: occ("SPY", "270130", "P", 90), gamma: 0.01, open_interest: 500, volume: 5, iv: 0.25 },
  ];
  return {
    timestamp: "2026-12-24 09:30:00",
    data: {
      symbol: "SPY",
      current_price: spot,
      options,
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("parses OCC option symbols into root, expiry, type, and strike", () => {
  assert.deepEqual(parseOccSymbol("SPY261224C00600000"), {
    root: "SPY",
    expiry: "2026-12-24",
    type: "C",
    strike: 600,
  });
  assert.deepEqual(parseOccSymbol("SPXW261224P07300000"), {
    root: "SPXW",
    expiry: "2026-12-24",
    type: "P",
    strike: 7300,
  });
  assert.deepEqual(parseOccSymbol("B1SPY261224C00520500"), {
    root: "B1SPY",
    expiry: "2026-12-24",
    type: "C",
    strike: 520.5,
  });
  for (const bad of ["", "SPY", "SPY261224X00600000", "SPY261324C00600000", "../etc", "http://evil.com", null]) {
    assert.equal(parseOccSymbol(bad), null);
  }
});

test("computes per-contract GEX with calls positive and puts negative", () => {
  const spot = 100;
  const gamma = 0.02;
  const oi = 50;
  const expected = gamma * oi * CONTRACT_MULTIPLIER * spot * spot * GEX_MOVE;
  assert.equal(CONTRACT_MULTIPLIER, 100);
  assert.equal(GEX_MOVE, 0.01);
  assert.equal(contractGex({ gamma, openInterest: oi, spot, type: "C" }), expected);
  assert.equal(contractGex({ gamma, openInterest: oi, spot, type: "P" }), -expected);
  assert.equal(contractGex({ gamma: 0, openInterest: oi, spot, type: "C" }), 0);
});

test("selects call wall, put wall, and pin strike from signed net GEX", () => {
  const payload = computeGexPayload({
    symbol: "SPY",
    chain: chain(),
    nowMs: NOW_ET_OPEN,
  });
  const zero = payload.buckets["0dte"];
  assert.equal(zero.callWall, 105);
  assert.equal(zero.putWall, 95);
  assert.equal(zero.pinStrike, 105);
  assert.ok(zero.strikes.find((row) => row.strike === zero.callWall).netGex > 0);
  assert.ok(zero.strikes.find((row) => row.strike === zero.putWall).netGex < 0);
  assert.equal(zero.regime, zero.netGex >= 0 ? "positive" : "negative");
  assert.ok(zero.strikes.some((row) => row.strike === 100 && row.callOi === 1000 && row.putOi === 800));
  assert.ok(payload.buckets.all.byExpiry.length >= 3);
  assert.ok(payload.buckets.all.cumulativeCurve.length > 5);
});

test("filters expiry buckets for 0DTE, this week, 30D, and all", () => {
  const payload = computeGexPayload({
    symbol: "SPY",
    chain: chain(),
    nowMs: NOW_ET_OPEN,
  });
  assert.equal(payload.zeroDteFallbackExpiry, null);
  assert.ok(payload.buckets["0dte"].contractsUsed < payload.buckets.week.contractsUsed);
  assert.ok(payload.buckets.week.contractsUsed <= payload.buckets["30d"].contractsUsed);
  assert.ok(payload.buckets["30d"].contractsUsed <= payload.buckets.all.contractsUsed);
  assert.equal(payload.buckets["0dte"].byExpiry.every((row) => row.expiry === "2026-12-24"), true);
  assert.equal(payload.buckets.week.byExpiry.every((row) => row.expiry <= "2026-12-25"), true);
  assert.equal(payload.buckets["30d"].byExpiry.every((row) => row.expiry <= "2027-01-23"), true);
  assert.deepEqual(expiryBucketIds(), ["0dte", "week", "30d", "all"]);
});

test("falls back 0DTE to the nearest upcoming expiry when today has none", () => {
  const payload = computeGexPayload({
    symbol: "SPY",
    chain: chain({
      options: [
        { option: occ("SPY", "261226", "C", 100), gamma: 0.02, open_interest: 400, volume: 4, iv: 0.2 },
        { option: occ("SPY", "261226", "P", 100), gamma: 0.02, open_interest: 300, volume: 3, iv: 0.2 },
        { option: occ("SPY", "270130", "C", 110), gamma: 0.01, open_interest: 500, volume: 5, iv: 0.25 },
      ],
    }),
    nowMs: NOW_ET_OPEN,
  });
  assert.equal(payload.zeroDteFallbackExpiry, "2026-12-26");
  assert.equal(payload.buckets["0dte"].byExpiry[0].expiry, "2026-12-26");
});

test("finds the Black-Scholes gamma flip as the zero crossing nearest spot", () => {
  const contracts = [
    { expiry: "2026-12-24", type: "C", strike: 100, openInterest: 100, iv: 0.2 },
    { expiry: "2026-12-24", type: "P", strike: 100, openInterest: 400, iv: 0.2 },
  ];
  const gammaAtm = blackScholesGamma({ spot: 100, strike: 100, tYears: 1 / 365, iv: 0.2 });
  assert.ok(gammaAtm > 0);
  const flip = findGammaFlip({ contracts, spot: 100, nowMs: NOW_ET_OPEN });
  assert.equal(typeof flip, "number");
  assert.ok(flip > 80 && flip < 120);
});

test("maps index symbols to the CBOE underscore feed and rejects forged hosts", () => {
  assert.deepEqual(parseGexSymbol("spx"), { ok: true, symbol: "SPX", cboeSym: "_SPX" });
  assert.deepEqual(parseGexSymbol(" ndx "), { ok: true, symbol: "NDX", cboeSym: "_NDX" });
  assert.deepEqual(parseGexSymbol("VIX"), { ok: true, symbol: "VIX", cboeSym: "_VIX" });
  assert.deepEqual(parseGexSymbol("RUT"), { ok: true, symbol: "RUT", cboeSym: "_RUT" });
  assert.deepEqual(parseGexSymbol("XSP"), { ok: true, symbol: "XSP", cboeSym: "_XSP" });
  assert.deepEqual(parseGexSymbol("SPY"), { ok: true, symbol: "SPY", cboeSym: "SPY" });
  for (const bad of ["", "../etc", "http://evil.com", "_SPX", "SPX.json", "SPY/../../", "TOOLONG", "spy$", "BRK.B"]) {
    assert.equal(parseGexSymbol(bad).ok, false);
  }
  assert.equal(CBOE_OPTIONS_HOST, "https://cdn.cboe.com");
  assert.equal(cboeChainUrl("_SPX"), "https://cdn.cboe.com/api/global/delayed_quotes/options/_SPX.json");
  assert.equal(parseGexQuery(new URL("http://localhost/api/gex?symbol=SPX&url=https://evil.example")).ok, false);
  assert.equal(parseGexQuery(new URL("http://localhost/api/gex?symbol=SPX&host=evil.example")).ok, false);
  assert.equal(parseGexQuery(new URL("http://localhost/api/gex?symbol=SPX&feed=http://127.0.0.1")).ok, false);
});

test("GET /api/gex fetches only the hardcoded CBOE URL and caches for 60s", async () => {
  clearGexCache();
  const fetched = [];
  const fetchImpl = async (url, init) => {
    fetched.push({ url: String(url), init });
    return jsonResponse(chain());
  };
  const cache = new Map();
  const first = await gexApiResponse(new Request("http://localhost/api/gex?symbol=SPY"), {
    fetchImpl,
    now: () => NOW_ET_OPEN,
    cache,
  });
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.symbol, "SPY");
  assert.equal(body.spot, 100);
  assert.ok(body.buckets.all.strikes.length > 0);
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0].url, "https://cdn.cboe.com/api/global/delayed_quotes/options/SPY.json");
  assert.equal(fetched[0].init.redirect, "follow");
  assert.match(String(fetched[0].init.headers["User-Agent"] ?? fetched[0].init.headers["user-agent"]), /Mozilla/);
  assert.equal(fetched[0].init.headers.Accept ?? fetched[0].init.headers.accept, "application/json");
  assert.equal(fetched[0].init.headers.Referer ?? fetched[0].init.headers.referer, "https://www.cboe.com/");

  const cached = await gexApiResponse(new Request("http://localhost/api/gex?symbol=SPY"), {
    fetchImpl,
    now: () => NOW_ET_OPEN + 30_000,
    cache,
  });
  assert.equal(cached.status, 200);
  assert.equal(fetched.length, 1);
});

test("invalid symbol, path traversal, and forged url params return 400 with zero fetches", async () => {
  const cases = [
    "http://localhost/api/gex?symbol=../etc",
    "http://localhost/api/gex?symbol=http://evil.com",
    "http://localhost/api/gex?symbol=SPY&url=https://evil.example/x",
    "http://localhost/api/gex?symbol=SPY&host=127.0.0.1",
    "http://localhost/api/gex?symbol=SPY&feed=https://evil.example",
    "http://localhost/api/gex",
  ];
  for (const url of cases) {
    let fetches = 0;
    const response = await gexApiResponse(new Request(url), {
      fetchImpl: async () => {
        fetches += 1;
        return jsonResponse(chain());
      },
      now: () => NOW_ET_OPEN,
      cache: new Map(),
    });
    assert.equal(response.status, 400, url);
    assert.equal(fetches, 0, url);
  }
});

test("POST PUT DELETE /api/gex return 405 with zero fetches", async () => {
  for (const method of ["POST", "PUT", "DELETE"]) {
    let fetches = 0;
    const response = await gexApiResponse(new Request("http://localhost/api/gex?symbol=SPY", { method }), {
      fetchImpl: async () => {
        fetches += 1;
        return jsonResponse(chain());
      },
      now: () => NOW_ET_OPEN,
      cache: new Map(),
    });
    assert.equal(response.status, 405);
    assert.equal(fetches, 0);
  }
});

test("DST-safe ET window accepts weekday slots and skips otherwise", () => {
  const openEst = evaluateEtSnapshotWindow(Date.parse("2026-01-15T14:45:00.000Z")); // 09:45 EST Thu
  assert.equal(openEst.ok, true);
  assert.equal(openEst.slot, "open");
  const openEdt = evaluateEtSnapshotWindow(Date.parse("2026-07-15T13:45:00.000Z")); // 09:45 EDT Wed
  assert.equal(openEdt.ok, true);
  assert.equal(openEdt.slot, "open");
  const midday = evaluateEtSnapshotWindow(Date.parse("2026-12-24T17:00:00.000Z")); // 12:00 EST
  assert.equal(midday.ok, true);
  assert.equal(midday.slot, "midday");
  const close = evaluateEtSnapshotWindow(Date.parse("2026-12-24T21:15:00.000Z")); // 16:15 EST
  assert.equal(close.ok, true);
  assert.equal(close.slot, "close");
  const tooEarly = evaluateEtSnapshotWindow(Date.parse("2026-12-24T14:30:00.000Z")); // 09:30 EST
  assert.equal(tooEarly.ok, false);
  const weekend = evaluateEtSnapshotWindow(Date.parse("2026-12-26T14:45:00.000Z")); // Saturday
  assert.equal(weekend.ok, false);
  const nearOpen = evaluateEtSnapshotWindow(Date.parse("2026-12-24T14:50:00.000Z")); // 09:50 EST, within ±8m
  assert.equal(nearOpen.ok, true);
});

function snapshotEnv(overrides = {}) {
  return {
    SUPABASE_URL: "https://project-ref.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: SECRET,
    ...overrides,
  };
}

test("GET /api/gex/snapshots returns configured false when Supabase env is absent", async () => {
  const response = await snapshotsApiResponse(new Request("http://localhost/api/gex/snapshots?symbol=SPX"), {
    env: {},
    fetchImpl: async () => {
      throw new Error("should not fetch");
    },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { snapshots: [], configured: false });
});

test("POST /api/gex/snapshots without or with a wrong bearer returns 401 and writes nothing", async () => {
  let fetches = 0;
  let writes = 0;
  const fetchImpl = async () => {
    fetches += 1;
    throw new Error(SECRET);
  };
  const store = {
    list: async () => [],
    get: async () => null,
    insert: async () => {
      writes += 1;
      return { id: 1 };
    },
  };
  const missing = await snapshotsApiResponse(new Request("http://localhost/api/gex/snapshots", { method: "POST", body: "{}" }), {
    env: snapshotEnv(),
    fetchImpl,
    store,
    now: () => NOW_ET_OPEN,
  });
  const wrong = await snapshotsApiResponse(
    new Request("http://localhost/api/gex/snapshots", {
      method: "POST",
      headers: { authorization: "Bearer forged-bearer-value" },
      body: "{}",
    }),
    { env: snapshotEnv(), fetchImpl, store, now: () => NOW_ET_OPEN },
  );
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(fetches, 0);
  assert.equal(writes, 0);
  assert.equal((await missing.text()).includes(SECRET), false);
  assert.equal((await wrong.text()).includes(SECRET), false);
});

test("POST /api/gex/snapshots accepts the snapshot secret and skips outside the ET window", async () => {
  let fetches = 0;
  const store = {
    list: async () => [],
    get: async () => null,
    insert: async () => ({ id: 7 }),
  };
  const skipped = await snapshotsApiResponse(
    new Request("http://localhost/api/gex/snapshots", {
      method: "POST",
      headers: { authorization: `Bearer ${SNAPSHOT_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ enforceEtWindow: true, symbols: ["SPY"] }),
    }),
    {
      env: snapshotEnv({ GEX_SNAPSHOT_SECRET: SNAPSHOT_SECRET }),
      fetchImpl: async () => {
        fetches += 1;
        return jsonResponse(chain());
      },
      store,
      now: () => Date.parse("2026-12-24T14:30:00.000Z"),
      cache: new Map(),
    },
  );
  assert.equal(skipped.status, 200);
  const body = await skipped.json();
  assert.equal(body.skipped, true);
  assert.equal(fetches, 0);
});

test("gex_snapshots migration forces RLS and grants only the service role", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261224120000_gex_snapshots.sql", import.meta.url), "utf8");
  assert.match(sql, /create table public\.gex_snapshots/i);
  assert.match(sql, /alter table public\.gex_snapshots enable row level security/i);
  assert.match(sql, /alter table public\.gex_snapshots force row level security/i);
  assert.match(sql, /revoke all on table public\.gex_snapshots from public, anon, authenticated/i);
  assert.match(sql, /grant select, insert, update, delete on table public\.gex_snapshots to service_role/i);
});

function yahooChart(symbol = "^GSPC") {
  return {
    chart: {
      result: [{
        meta: { symbol, regularMarketPrice: 7378.44 },
        timestamp: [1_798_027_200, 1_798_030_800],
        indicators: {
          quote: [{
            open: [7360, 7370],
            high: [7375, 7382],
            low: [7355, 7368],
            close: [7370, 7378.44],
            volume: [1_000, 1_200],
          }],
        },
      }],
      error: null,
    },
  };
}

test("maps index tickers to Yahoo chart symbols and builds a hardcoded chart URL", () => {
  assert.equal(yahooSymbolFor("SPX"), "^GSPC");
  assert.equal(yahooSymbolFor("NDX"), "^NDX");
  assert.equal(yahooSymbolFor("VIX"), "^VIX");
  assert.equal(yahooSymbolFor("RUT"), "^RUT");
  assert.equal(yahooSymbolFor("XSP"), "^XSP");
  assert.equal(yahooSymbolFor("SPY"), "SPY");
  assert.equal(YAHOO_CHART_HOST, "https://query1.finance.yahoo.com");
  assert.equal(
    yahooChartUrl("^GSPC", "1h"),
    "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1h&range=1mo",
  );
  assert.equal(parseGexCandleQuery(new URL("http://localhost/api/gex/candles?symbol=SPX&interval=1h")).ok, true);
  assert.equal(parseGexCandleQuery(new URL("http://localhost/api/gex/candles?symbol=SPX&interval=2h")).ok, false);
  assert.equal(parseGexCandleQuery(new URL("http://localhost/api/gex/candles?symbol=SPX&url=https://evil.example")).ok, false);
});

test("GET /api/gex/candles fetches only the hardcoded Yahoo chart URL and caches for 60s", async () => {
  clearGexCandleCache();
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(String(url));
    return jsonResponse(yahooChart());
  };
  const cache = new Map();
  const first = await candlesApiResponse(new Request("http://localhost/api/gex/candles?symbol=SPX&interval=1h"), {
    fetchImpl,
    now: () => NOW_ET_OPEN,
    cache,
  });
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.symbol, "SPX");
  assert.equal(body.yahooSymbol, "^GSPC");
  assert.equal(body.interval, "1h");
  assert.equal(body.candles.length, 2);
  assert.equal(body.candles[1].close, 7378.44);
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0], "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1h&range=1mo");
  const cached = await candlesApiResponse(new Request("http://localhost/api/gex/candles?symbol=SPX&interval=1h"), {
    fetchImpl,
    now: () => NOW_ET_OPEN + 20_000,
    cache,
  });
  assert.equal(cached.status, 200);
  assert.equal(fetched.length, 1);
});

test("invalid candle symbol, forged params, and bad interval return 400 with zero fetches", async () => {
  const cases = [
    "http://localhost/api/gex/candles?symbol=../etc&interval=1h",
    "http://localhost/api/gex/candles?symbol=http://evil.com&interval=1h",
    "http://localhost/api/gex/candles?symbol=SPX&interval=1h&url=https://evil.example",
    "http://localhost/api/gex/candles?symbol=SPX&interval=1h&host=127.0.0.1",
    "http://localhost/api/gex/candles?symbol=SPX&interval=3m",
    "http://localhost/api/gex/candles?interval=1h",
  ];
  for (const url of cases) {
    let fetches = 0;
    const response = await candlesApiResponse(new Request(url), {
      fetchImpl: async () => {
        fetches += 1;
        return jsonResponse(yahooChart());
      },
      now: () => NOW_ET_OPEN,
      cache: new Map(),
    });
    assert.equal(response.status, 400, url);
    assert.equal(fetches, 0, url);
  }
});

test("POST /api/gex/candles returns 405 with zero fetches", async () => {
  let fetches = 0;
  const response = await candlesApiResponse(new Request("http://localhost/api/gex/candles?symbol=SPX&interval=1h", { method: "POST" }), {
    fetchImpl: async () => {
      fetches += 1;
      return jsonResponse(yahooChart());
    },
    now: () => NOW_ET_OPEN,
    cache: new Map(),
  });
  assert.equal(response.status, 405);
  assert.equal(fetches, 0);
});

test("Yahoo candle fetch failure returns a graceful empty fallback", async () => {
  const response = await candlesApiResponse(new Request("http://localhost/api/gex/candles?symbol=SPY&interval=1D"), {
    fetchImpl: async () => {
      throw new Error("offline");
    },
    now: () => NOW_ET_OPEN,
    cache: new Map(),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.symbol, "SPY");
  assert.deepEqual(body.candles, []);
  assert.equal(body.unavailable, true);
});
