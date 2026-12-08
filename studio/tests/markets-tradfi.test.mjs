import assert from "node:assert/strict";
import test from "node:test";
import { parseVenueMarkets } from "../lib/market-rest.ts";
import { handleMarketsGet } from "../lib/markets-catalog.ts";

const BINANCE = {
  symbols: [
    { symbol: "BTCUSDT", status: "TRADING", baseAsset: "BTC", quoteAsset: "USDT", contractType: "PERPETUAL" },
    { symbol: "ETHUSDT", status: "TRADING", baseAsset: "ETH", quoteAsset: "USDT", contractType: "PERPETUAL" },
    { symbol: "ANTUSDT", status: "TRADING", baseAsset: "ANT", quoteAsset: "USDT", contractType: "TRADIFI_PERPETUAL" },
    { symbol: "TSLAUSDT", status: "TRADING", baseAsset: "TSLA", quoteAsset: "USDT", contractType: "TRADIFI_PERPETUAL" },
    { symbol: "OLDUSDT", status: "PENDING_TRADING", baseAsset: "OLD", quoteAsset: "USDT", contractType: "TRADIFI_PERPETUAL" },
    { symbol: "GOLDUSDT", status: "TRADING", baseAsset: "GOLD", quoteAsset: "USD", contractType: "TRADIFI_PERPETUAL" },
    { symbol: "QUARTERUSDT", status: "TRADING", baseAsset: "QUARTER", quoteAsset: "USDT", contractType: "CURRENT_QUARTER" },
    { symbol: "SOLUSDT", status: "TRADING", baseAsset: "SOL", quoteAsset: "USDT" },
  ],
};

const PERPETUAL_ONLY = [
  { symbol: "BTCUSDT", base: "BTC", quote: "USDT" },
  { symbol: "ETHUSDT", base: "ETH", quote: "USDT" },
  { symbol: "SOLUSDT", base: "SOL", quote: "USDT" },
];

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("Binance parsing without include stays the perpetual USDT list", () => {
  assert.deepEqual(parseVenueMarkets("binance", BINANCE), PERPETUAL_ONLY);
  assert.deepEqual(parseVenueMarkets("binance", BINANCE, { includeTradfi: false }), PERPETUAL_ONLY);
});

test("include=tradfi adds TRADING USDT TRADIFI_PERPETUAL rows with a tradfi tag", () => {
  const markets = parseVenueMarkets("binance", BINANCE, { includeTradfi: true });
  assert.deepEqual(markets.filter((market) => market.kind !== "tradfi"), PERPETUAL_ONLY);
  assert.deepEqual(markets.filter((market) => market.kind === "tradfi"), [
    { symbol: "ANTUSDT", base: "ANT", quote: "USDT", kind: "tradfi", underlying: "ANT" },
    { symbol: "TSLAUSDT", base: "TSLA", quote: "USDT", kind: "tradfi", underlying: "TSLA" },
  ]);
});

test("markets without include match today's tagged catalog and cache header", async () => {
  const calls = [];
  const fetchImpl = async (input) => {
    calls.push(String(input));
    return jsonResponse(BINANCE);
  };
  const response = await handleMarketsGet(new Request("http://localhost/api/markets?exchange=binance"), fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
  const payload = await response.json();
  assert.equal(payload.exchange, "binance");
  assert.equal(payload.source, "official");
  assert.deepEqual(payload.markets, PERPETUAL_ONLY.map((market) => ({ ...market, venue: "binance", kind: "perpetual" })));
  assert.equal(JSON.stringify(payload).includes("ANTUSDT"), false);
  assert.equal(JSON.stringify(payload).includes("underlying"), false);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/fapi\.binance\.com\/fapi\/v1\/exchangeInfo$/);
});

test("include=tradfi on the catalog route returns ANTUSDT and TSLAUSDT", async () => {
  const fetchImpl = async () => jsonResponse(BINANCE);
  const response = await handleMarketsGet(
    new Request("http://localhost/api/markets?exchange=binance&include=tradfi"),
    fetchImpl,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
  const payload = await response.json();
  const ant = payload.markets.find((market) => market.symbol === "ANTUSDT");
  const tsla = payload.markets.find((market) => market.symbol === "TSLAUSDT");
  assert.equal(ant.kind, "tradfi");
  assert.equal(ant.underlying, "ANT");
  assert.equal(ant.venue, "binance");
  assert.equal(tsla.kind, "tradfi");
  assert.equal(tsla.underlying, "TSLA");
  assert.equal(payload.markets.some((market) => market.symbol === "OLDUSDT"), false);
  assert.equal(payload.markets.some((market) => market.symbol === "QUARTERUSDT"), false);
});

test("unknown include and unknown exchange are rejected before any upstream call", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse(BINANCE);
  };
  const include = await handleMarketsGet(
    new Request("http://localhost/api/markets?exchange=binance&include=foo"),
    fetchImpl,
  );
  assert.equal(include.status, 400);
  assert.deepEqual(await include.json(), { error: "Supported include values: tradfi" });
  const exchange = await handleMarketsGet(new Request("http://localhost/api/markets?exchange=unknown"), fetchImpl);
  assert.equal(exchange.status, 400);
  assert.deepEqual(await exchange.json(), { error: "Supported exchanges: bybit, binance, okx, bitget" });
  const folded = await handleMarketsGet(
    new Request("http://localhost/api/markets?exchange=binance&include=TRADFI"),
    fetchImpl,
  );
  assert.equal(folded.status, 400);
  assert.equal(calls, 0);
});

test("a failed Binance host falls through to the mirror, then to the static catalog without internal text", async () => {
  const secret = "password=supersecret token=abc /opt/app";
  let calls = 0;
  const mirror = async (input) => {
    calls += 1;
    const url = String(input);
    if (url.includes("fapi.binance.com")) return new Response(secret, { status: 502 });
    if (url.includes("data-api.binance.vision")) return jsonResponse(BINANCE);
    return new Response(secret, { status: 500 });
  };
  const recovered = await handleMarketsGet(
    new Request("http://localhost/api/markets?exchange=binance&include=tradfi"),
    mirror,
  );
  assert.equal(recovered.status, 200);
  const recoveredBody = await recovered.json();
  assert.equal(recoveredBody.source, "public-mirror");
  assert.equal(recoveredBody.markets.some((market) => market.symbol === "ANTUSDT"), true);
  assert.equal(JSON.stringify(recoveredBody).includes("supersecret"), false);
  assert.equal(calls, 2);

  const down = async () => new Response(secret, { status: 500 });
  const fallback = await handleMarketsGet(
    new Request("http://localhost/api/markets?exchange=binance&include=tradfi"),
    down,
  );
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
  const text = await fallback.text();
  assert.equal(text.includes("supersecret"), false);
  assert.equal(text.includes("password"), false);
  assert.equal(text.includes("/opt/app"), false);
  assert.equal(text.includes("token="), false);
  const payload = JSON.parse(text);
  assert.equal(payload.exchange, "binance");
  assert.equal(payload.source, "fallback");
  assert.deepEqual(payload.markets.map((market) => market.symbol), ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT"]);
  assert.equal(payload.error, undefined);
});
