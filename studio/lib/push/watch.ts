/**
 * Minute watcher. A bearer that is not the service role key is rejected before any
 * price fetch, database write, or APNs call. Device tokens are sent only to Apple.
 */
import { runLiqBreakJob } from "../liq-breaks-job.ts";
import { createSupabaseBreakStore, type LiqBreakStore } from "../liq-breaks-store.ts";
import { apnsPushRequest, buildApnsJwt, parseApnsEnv, shouldDisableToken } from "./apns.ts";
import { isApnsToken } from "./input.ts";
import { readSupabaseEnv, type EnvSource } from "./register.ts";
import { createSupabaseWatchStore, type PushWatchStore, type WatchedToken } from "./store.ts";
import { closesFromKlines, levelsFromKeyLevelsPayload, parseWatchedSymbols, planSymbolTouches } from "./touch.ts";

const KEY_LEVELS_SUFFIX = "/api/key-levels";
const KLINES_SUFFIX = "/api/klines";
const DEFAULT_KEY_LEVELS = "https://trading-hub-iota.vercel.app/api/key-levels";
const DEFAULT_KLINES = "https://trading-hub-iota.vercel.app/api/klines";

export type LiqPushDeps = {
  source: EnvSource;
  store: PushWatchStore;
  breaks?: LiqBreakStore;
  fetchImpl: typeof fetch;
  nowSeconds: () => number;
};

type Ready = {
  pem: string;
  keyId: string;
  teamId: string;
  topic: string;
  apnsEnv: "development" | "production";
  symbols: string[];
  keyLevelsUrl: string;
  klinesUrl: string;
  serviceRoleKey: string;
};

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function unavailable(): Response {
  return json(503, { ok: false, error: "Push watcher is unavailable." });
}

function bearer(request: Request): string {
  const header = request.headers.get("authorization");
  if (!header) return "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
  return match?.[1] ?? "";
}

function secretsEqual(left: string, right: string): boolean {
  const encodedLeft = new TextEncoder().encode(left);
  const encodedRight = new TextEncoder().encode(right);
  if (encodedLeft.length === 0 || encodedRight.length === 0) return false;
  const length = Math.max(encodedLeft.length, encodedRight.length);
  let diff = encodedLeft.length === encodedRight.length ? 0 : 1;
  for (let index = 0; index < length; index += 1) diff |= (encodedLeft[index] ?? 0) ^ (encodedRight[index] ?? 0);
  return diff === 0;
}

function httpsEndpoint(raw: string | undefined, fallback: string, suffix: string): string | null {
  const value = raw == null || raw.trim() === "" ? fallback : raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/$/, "");
  if (!path.endsWith(suffix)) return null;
  return `${url.origin}${path}`;
}

export function readPushMarketUrls(source: EnvSource): { keyLevelsUrl: string; klinesUrl: string } | null {
  const keyLevelsUrl = httpsEndpoint(source.LIQ_PUSH_KEY_LEVELS_URL, DEFAULT_KEY_LEVELS, KEY_LEVELS_SUFFIX);
  const klinesUrl = httpsEndpoint(source.LIQ_PUSH_KLINES_URL, DEFAULT_KLINES, KLINES_SUFFIX);
  if (!keyLevelsUrl || !klinesUrl) return null;
  return { keyLevelsUrl, klinesUrl };
}

function readReady(source: EnvSource): Ready | null {
  const supabase = readSupabaseEnv(source);
  if (!supabase.ok) return null;
  const apnsEnv = parseApnsEnv(source.APNS_ENV);
  const keyId = source.APNS_KEY_ID?.trim() ?? "";
  const teamId = source.APNS_TEAM_ID?.trim() ?? "";
  const topic = source.APNS_TOPIC?.trim() ?? "";
  const pem = source.APNS_KEY_P8 ?? "";
  const urls = readPushMarketUrls(source);
  if (!apnsEnv || !/^[A-Za-z0-9]{10}$/.test(keyId) || !/^[A-Z0-9]{10}$/.test(teamId)) return null;
  if (!/^[A-Za-z0-9.-]{3,80}$/.test(topic) || !topic.includes(".")) return null;
  if (pem.trim().length < 40) return null;
  if (!urls) return null;
  const { keyLevelsUrl, klinesUrl } = urls;
  return {
    pem,
    keyId,
    teamId,
    topic,
    apnsEnv,
    symbols: parseWatchedSymbols(source.LIQ_PUSH_SYMBOLS),
    keyLevelsUrl,
    klinesUrl,
    serviceRoleKey: supabase.serviceRoleKey,
  };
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

function matchingTokens(tokens: readonly WatchedToken[], env: Ready["apnsEnv"]): WatchedToken[] {
  return tokens.filter((token) => token.env === env && isApnsToken(token.token));
}

export async function handleLiqPush(request: Request, deps: LiqPushDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed." });
  const configured = readSupabaseEnv(deps.source);
  if (!configured.ok) return unavailable();
  if (!secretsEqual(bearer(request), configured.serviceRoleKey)) return json(401, { ok: false, error: "Unauthorized." });
  if (deps.breaks) {
    const urls = readPushMarketUrls(deps.source);
    if (!urls) return unavailable();
    return runLiqBreakJob({
      source: deps.source,
      store: deps.store,
      breaks: deps.breaks,
      fetchImpl: deps.fetchImpl,
      nowSeconds: deps.nowSeconds,
      urls,
    });
  }
  const ready = readReady(deps.source);
  if (!ready) return unavailable();
  let jwt: string;
  try {
    jwt = await buildApnsJwt({
      teamId: ready.teamId,
      keyId: ready.keyId,
      privateKeyPem: ready.pem,
      nowSeconds: deps.nowSeconds(),
    });
  } catch {
    return unavailable();
  }
  let tokens: WatchedToken[] = [];
  try {
    tokens = await deps.store.listEnabledTokens();
  } catch {
    return unavailable();
  }
  const audience = matchingTokens(tokens, ready.apnsEnv);
  let fired = 0;
  let sent = 0;
  let disabled = 0;
  for (const symbol of ready.symbols) {
    const levelsBody = await readJson(deps.fetchImpl, `${ready.keyLevelsUrl}?symbol=${encodeURIComponent(symbol)}`);
    const klineBody = await readJson(deps.fetchImpl, `${ready.klinesUrl}?exchange=bybit&symbol=${encodeURIComponent(symbol)}&interval=1&limit=2`);
    if (!levelsBody || !klineBody) continue;
    let already: number[] = [];
    try {
      already = await deps.store.firedPrices(symbol);
    } catch {
      continue;
    }
    const closes = closesFromKlines(klineBody);
    if (closes.prev == null || closes.price == null) continue;
    const plan = planSymbolTouches({
      symbol,
      prev: closes.prev,
      price: closes.price,
      levels: levelsFromKeyLevelsPayload(levelsBody),
      firedPrices: already,
      now: deps.nowSeconds() * 1000,
    });
    for (const fire of plan.fires) {
      try {
        await deps.store.recordFire({ scope: "global", symbol: fire.symbol, price: fire.price, side: fire.side });
      } catch {
        continue;
      }
      fired += 1;
      for (const token of audience) {
        const push = apnsPushRequest({
          env: ready.apnsEnv,
          topic: ready.topic,
          deviceToken: token.token.toLowerCase(),
          jwt,
          message: fire.message,
        });
        try {
          const response = await deps.fetchImpl(push.url, {
            method: "POST",
            headers: push.headers,
            body: push.body,
            cache: "no-store",
            signal: AbortSignal.timeout(8_000),
          });
          const responseText = await response.text();
          if (response.ok) sent += 1;
          else if (shouldDisableToken(response.status, responseText)) {
            await deps.store.disableToken(token.token);
            disabled += 1;
          }
        } catch {
          /* a failed send stays fired so the same level is not retried next minute */
        }
      }
    }
  }
  return json(200, { ok: true, fired, sent, disabled });
}

export function handleLiqPushRequest(request: Request, source: EnvSource = process.env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const env = readSupabaseEnv(source);
  const breaks = env.ok ? createSupabaseBreakStore(env, fetchImpl) : undefined;
  const store: PushWatchStore = env.ok
    ? createSupabaseWatchStore(env, fetchImpl)
    : {
      listEnabledTokens: async () => [],
      firedPrices: async () => [],
      recordFire: async () => {},
      disableToken: async () => {},
    };
  return handleLiqPush(request, {
    source,
    store,
    breaks,
    fetchImpl,
    nowSeconds: () => Math.floor(Date.now() / 1000),
  });
}
