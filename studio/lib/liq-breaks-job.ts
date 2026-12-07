/**
 * Minute pass for liquidation snapshots, break rows, and APNs first-touch.
 * Callers must already have accepted the service role bearer. This module does not read that header.
 * A push failure does not remove break rows or snapshots written earlier in the pass.
 */
import { apnsPushRequest, buildApnsJwt, parseApnsEnv, shouldDisableToken } from "./push/apns.ts";
import { isApnsToken } from "./push/input.ts";
import type { EnvSource } from "./push/register.ts";
import type { PushWatchStore, WatchedToken } from "./push/store.ts";
import { parseWatchedSymbols } from "./push/touch.ts";
import { candlesFromKlines, clustersFromKeyLevels, parseBreakSymbols, parseLookbackMinutes, parsePushMinUsd, planSymbolMinute, type PlannedPush } from "./liq-breaks.ts";
import { sameLiqLevel } from "./mobile/liq-cluster-alerts.ts";
import type { LiqBreakStore } from "./liq-breaks-store.ts";

type Urls = { keyLevelsUrl: string; klinesUrl: string };

type ApnsReady = {
  pem: string;
  keyId: string;
  teamId: string;
  topic: string;
  apnsEnv: "development" | "production";
};

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function readApnsReady(source: EnvSource): ApnsReady | null {
  const apnsEnv = parseApnsEnv(source.APNS_ENV);
  const keyId = source.APNS_KEY_ID?.trim() ?? "";
  const teamId = source.APNS_TEAM_ID?.trim() ?? "";
  const topic = source.APNS_TOPIC?.trim() ?? "";
  const pem = source.APNS_KEY_P8 ?? "";
  if (!apnsEnv || !/^[A-Za-z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId)) return null;
  if (!/^[A-Za-z0-9.-]{3,80}$/.test(topic) || !topic.includes(".")) return null;
  if (pem.trim().length < 40) return null;
  return { pem, keyId, teamId, topic, apnsEnv };
}

async function readJson(fetchImpl: typeof fetch, url: string): Promise<unknown | null> {
  try {
    const response = await fetchImpl(url, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!response.ok) return null;
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

function unionSymbols(left: readonly string[], right: readonly string[]): string[] {
  const out: string[] = [];
  for (const symbol of [...left, ...right]) if (!out.includes(symbol)) out.push(symbol);
  return out;
}

function matchingTokens(tokens: readonly WatchedToken[], env: ApnsReady["apnsEnv"]): WatchedToken[] {
  return tokens.filter((token) => token.env === env && isApnsToken(token.token));
}

function markPrice(body: unknown, fallback: number): number {
  if (!body || typeof body !== "object") return fallback;
  const mark = (body as { markPrice?: unknown }).markPrice;
  return typeof mark === "number" && Number.isFinite(mark) && mark > 0 ? mark : fallback;
}

export async function runLiqBreakJob(input: {
  source: EnvSource;
  store: PushWatchStore;
  breaks: LiqBreakStore;
  fetchImpl: typeof fetch;
  nowSeconds: () => number;
  urls: Urls;
}): Promise<Response> {
  const pushSymbols = parseWatchedSymbols(input.source.LIQ_PUSH_SYMBOLS);
  const breakSymbols = parseBreakSymbols(input.source.LIQ_BREAK_SYMBOLS);
  const lookback = parseLookbackMinutes(input.source.LIQ_LOOKBACK_MINUTES);
  const symbols = unionSymbols(breakSymbols, pushSymbols);
  const nowMs = input.nowSeconds() * 1000;
  const cutoffIso = new Date(nowMs - lookback * 60_000).toISOString();
  const apns = readApnsReady(input.source);
  const queued: PlannedPush[] = [];
  let logged = 0;
  for (const symbol of symbols) {
    const levelsBody = await readJson(input.fetchImpl, `${input.urls.keyLevelsUrl}?symbol=${encodeURIComponent(symbol)}`);
    const klineBody = await readJson(input.fetchImpl, `${input.urls.klinesUrl}?exchange=bybit&symbol=${encodeURIComponent(symbol)}&interval=1&limit=${lookback + 2}`);
    if (!levelsBody || !klineBody) continue;
    let stored: Awaited<ReturnType<LiqBreakStore["listSnapshots"]>> = [];
    try {
      stored = await input.breaks.listSnapshots(symbol, cutoffIso);
    } catch {
      continue;
    }
    let firedPrices: number[] = [];
    let canPush = Boolean(apns) && pushSymbols.includes(symbol);
    if (canPush) {
      try {
        firedPrices = await input.store.firedPrices(symbol);
      } catch {
        canPush = false;
      }
    }
    const current = clustersFromKeyLevels(levelsBody);
    const candles = candlesFromKlines(klineBody);
    const planned = planSymbolMinute({
      symbol,
      candles,
      current,
      prior: stored.map((row) => ({ id: row.id, klineTsMs: Date.parse(row.klineTs), clusters: row.clusters })),
      nowMs,
      lookbackMinutes: lookback,
      firedPrices,
      markPrice: markPrice(levelsBody, candles[candles.length - 1]?.close ?? 0),
      log: breakSymbols.includes(symbol),
      push: canPush,
      pushMinUsd: parsePushMinUsd(input.source.LIQ_PUSH_MIN_USD),
    });
    if (planned.snapshot) {
      try {
        await input.breaks.insertSnapshot(planned.snapshot);
      } catch {
        /* a failed snapshot must not block the break rows already decided */
      }
    }
    if (planned.breaks.length > 0) {
      try {
        logged += await input.breaks.insertBreaks(planned.breaks);
      } catch {
        /* keep going so one symbol does not drop the rest */
      }
    }
    if (canPush) queued.push(...planned.pushes);
  }
  try {
    await input.breaks.pruneSnapshots(cutoffIso);
  } catch {
    /* retention retries next minute; break rows stay */
  }
  if (!apns) return json(200, { ok: true, fired: 0, sent: 0, disabled: 0, breaks: logged });
  let jwt = "";
  try {
    jwt = await buildApnsJwt({ teamId: apns.teamId, keyId: apns.keyId, privateKeyPem: apns.pem, nowSeconds: input.nowSeconds() });
  } catch {
    return json(200, { ok: true, fired: 0, sent: 0, disabled: 0, breaks: logged });
  }
  let tokens: WatchedToken[] = [];
  try {
    tokens = await input.store.listEnabledTokens();
  } catch {
    return json(200, { ok: true, fired: 0, sent: 0, disabled: 0, breaks: logged });
  }
  const audience = matchingTokens(tokens, apns.apnsEnv);
  let fired = 0;
  let sent = 0;
  let disabled = 0;
  for (const fire of queued) {
    let already: number[] = [];
    try {
      already = await input.store.firedPrices(fire.symbol);
    } catch {
      continue;
    }
    if (already.some((price) => sameLiqLevel(price, fire.price))) continue;
    try {
      await input.store.recordFire({ scope: "global", symbol: fire.symbol, price: fire.price, side: fire.side });
    } catch {
      continue;
    }
    fired += 1;
    for (const token of audience) {
      const push = apnsPushRequest({
        env: apns.apnsEnv,
        topic: apns.topic,
        deviceToken: token.token.toLowerCase(),
        jwt,
        message: fire.message,
      });
      try {
        const response = await input.fetchImpl(push.url, {
          method: "POST",
          headers: push.headers,
          body: push.body,
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        });
        const responseText = await response.text();
        if (response.ok) sent += 1;
        else if (shouldDisableToken(response.status, responseText)) {
          await input.store.disableToken(token.token);
          disabled += 1;
        }
      } catch {
        /* the fire stays recorded; the break row is already stored */
      }
    }
  }
  return json(200, { ok: true, fired, sent, disabled, breaks: logged });
}
