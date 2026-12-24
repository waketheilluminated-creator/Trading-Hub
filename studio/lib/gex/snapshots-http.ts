/**
 * Trust boundary for /api/gex/snapshots.
 * Allow GET: list by validated symbol, or load one snapshot by numeric id, through the server store.
 * Allow POST: Authorization Bearer matching GEX_SNAPSHOT_SECRET when set, otherwise SUPABASE_SERVICE_ROLE_KEY,
 * compared with timing-safe equality, then compute and insert snapshots.
 * Deny: missing/invalid bearer, invalid query/body. Denied calls do not fetch CBOE or write PostgREST.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { loadGexPayload, type GexHttpDeps } from "./http.ts";
import { evaluateEtSnapshotWindow, type SnapshotSlot } from "./et-window.ts";
import { parseGexSymbol } from "./symbol.ts";
import {
  createSupabaseGexStore,
  readGexSupabaseEnv,
  type GexSnapshotStore,
} from "./snapshots-store.ts";

const DEFAULT_SYMBOLS = ["SPX", "SPY", "QQQ", "NVDA", "TSLA"];
const SLOTS = new Set(["open", "midday", "close", "adhoc"]);

export type SnapshotsHttpDeps = GexHttpDeps & {
  env?: Record<string, string | undefined>;
  store?: GexSnapshotStore;
};

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function secretsEqual(left: string, right: string): boolean {
  if (!left || !right) return false;
  return timingSafeEqual(digest(left), digest(right));
}

function bearerToken(request: Request): string {
  const header = request.headers.get("authorization");
  if (!header) return "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
  return match?.[1] ?? "";
}

function authorized(request: Request, env: Record<string, string | undefined>): boolean {
  const token = bearerToken(request);
  const snapshotSecret = env.GEX_SNAPSHOT_SECRET?.trim() ?? "";
  const serviceRole = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const expected = snapshotSecret || serviceRole;
  return secretsEqual(token, expected);
}

function parseLimit(raw: string | null): number | null {
  if (raw == null || raw === "") return 40;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return null;
  return limit;
}

function resolveStore(deps: SnapshotsHttpDeps, env: Record<string, string | undefined>): GexSnapshotStore | null {
  if (deps.store) return deps.store;
  const configured = readGexSupabaseEnv(env);
  if (!configured) return null;
  return createSupabaseGexStore(configured, deps.fetchImpl ?? fetch);
}

async function handleGet(request: Request, deps: SnapshotsHttpDeps, env: Record<string, string | undefined>): Promise<Response> {
  const url = new URL(request.url);
  for (const key of ["url", "host", "feed"]) {
    if (url.searchParams.has(key)) return json(400, { error: "Unsupported query parameter." });
  }
  const idRaw = url.searchParams.get("id");
  const store = resolveStore(deps, env);
  if (!store) {
    if (idRaw) return json(200, { snapshot: null, configured: false });
    return json(200, { snapshots: [], configured: false });
  }
  try {
    if (idRaw != null && idRaw !== "") {
      if (!/^\d{1,12}$/.test(idRaw)) return json(400, { error: "Snapshot id is invalid." });
      const snapshot = await store.get(Number(idRaw));
      if (!snapshot) return json(404, { error: "Snapshot not found." });
      return json(200, { snapshot, configured: true });
    }
    const parsed = parseGexSymbol(url.searchParams.get("symbol"));
    if (!parsed.ok) return json(400, { error: parsed.error });
    const limit = parseLimit(url.searchParams.get("limit"));
    if (limit == null) return json(400, { error: "Limit is invalid." });
    const snapshots = await store.list(parsed.symbol, limit);
    return json(200, { snapshots, configured: true });
  } catch {
    return json(502, { error: "GEX snapshots are unavailable." });
  }
}

async function handlePost(request: Request, deps: SnapshotsHttpDeps, env: Record<string, string | undefined>): Promise<Response> {
  if (!authorized(request, env)) return json(401, { error: "Unauthorized" });
  let body: Record<string, unknown> = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json(400, { error: "Body is invalid." });
      body = parsed as Record<string, unknown>;
    } catch {
      return json(400, { error: "Body is invalid." });
    }
  }
  const enforce = body.enforceEtWindow === true;
  const nowMs = (deps.now ?? Date.now)();
  let slot: SnapshotSlot = "adhoc";
  if (typeof body.slot === "string") {
    if (!SLOTS.has(body.slot)) return json(400, { error: "Slot is invalid." });
    slot = body.slot as SnapshotSlot;
  }
  if (enforce) {
    const window = evaluateEtSnapshotWindow(nowMs);
    if (!window.ok) return json(200, { skipped: true, reason: window.reason });
    slot = window.slot;
  }
  const requested = Array.isArray(body.symbols) ? body.symbols : DEFAULT_SYMBOLS;
  const symbols: string[] = [];
  for (const item of requested) {
    const parsed = parseGexSymbol(item);
    if (!parsed.ok) return json(400, { error: parsed.error });
    symbols.push(parsed.symbol);
  }
  if (symbols.length === 0 || symbols.length > 12) return json(400, { error: "Symbols are invalid." });
  const store = resolveStore(deps, env);
  if (!store) return json(503, { error: "GEX snapshot storage is not configured." });

  const capturedAt = new Date(nowMs).toISOString();
  const saved: Array<{ symbol: string; id: number }> = [];
  for (const symbol of symbols) {
    const mapped = parseGexSymbol(symbol);
    if (!mapped.ok) return json(400, { error: mapped.error });
    const payload = await loadGexPayload(mapped.symbol, mapped.cboeSym, deps);
    const bucket = payload.buckets.all;
    const inserted = await store.insert({
      symbol: mapped.symbol,
      captured_at: capturedAt,
      slot,
      source_asof: payload.sourceAsof,
      spot: payload.spot,
      summary: {
        netGex: bucket.netGex,
        callGex: bucket.callGex,
        putGex: bucket.putGex,
        regime: bucket.regime,
        callWall: bucket.callWall,
        putWall: bucket.putWall,
        gammaFlip: bucket.gammaFlip,
        pinStrike: bucket.pinStrike,
        zeroDteFallbackExpiry: payload.zeroDteFallbackExpiry,
      },
      payload,
    });
    saved.push({ symbol: mapped.symbol, id: inserted.id });
  }
  return json(200, { ok: true, slot, capturedAt, saved });
}

export async function snapshotsApiResponse(request: Request, deps: SnapshotsHttpDeps = {}): Promise<Response> {
  const env = deps.env ?? process.env;
  if (request.method === "GET") return handleGet(request, deps, env);
  if (request.method === "POST") return handlePost(request, deps, env);
  return json(405, { error: "Method not allowed" });
}
