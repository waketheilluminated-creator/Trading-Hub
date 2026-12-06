/**
 * Trust boundary for device-token registration.
 * Allow: POST JSON with a UUID install id, an even-length hex APNs token, platform "ios",
 * and env "development" or "production", under the per-instance rate limit, and only when
 * SUPABASE_URL is a Supabase origin. The store runs after those checks.
 * Deny: every other method, content type, body, and field. Denied calls do not call the store.
 * The service role key is never written into the response.
 */
import { isApnsToken, isInstallId, isPushEnv, type PushEnvName } from "./input.ts";
import { clientIp, createRateLimiter, type RateLimiter } from "./rate-limit.ts";
import { createSupabasePushStore, type DeviceTokenWrite, type PushStore } from "./store.ts";

const BODY_MAX = 2048;
const REGISTER_FIELDS = new Set(["installId", "token", "platform", "env"]);
const UNREGISTER_FIELDS = new Set(["installId"]);

export type EnvSource = Record<string, string | undefined>;

export type RegisterDeps = {
  store: PushStore;
  envReady: boolean;
  limiter: RateLimiter;
  now: () => number;
};

type Parsed =
  | { ok: true; value: DeviceTokenWrite }
  | { ok: false };

const registerLimiter = createRateLimiter(8, 60_000);
const unregisterLimiter = createRateLimiter(8, 60_000);

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function supabaseOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  const host = url.hostname.toLowerCase();
  if (url.protocol === "https:" && host.endsWith(".supabase.co") && host !== "supabase.co") return url.origin;
  if (url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) return url.origin;
  return null;
}

export function readSupabaseEnv(source: EnvSource): { ok: true; url: string; serviceRoleKey: string } | { ok: false } {
  const url = supabaseOrigin(source.SUPABASE_URL);
  const serviceRoleKey = source.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!url || serviceRoleKey.length < 20) return { ok: false };
  return { ok: true, url, serviceRoleKey };
}

function objectKeys(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

function parseRegisterBody(body: unknown): Parsed {
  const raw = objectKeys(body);
  if (!raw) return { ok: false };
  for (const key of Object.keys(raw)) if (!REGISTER_FIELDS.has(key)) return { ok: false };
  if (typeof raw.installId !== "string" || !isInstallId(raw.installId)) return { ok: false };
  if (typeof raw.token !== "string" || !isApnsToken(raw.token)) return { ok: false };
  if (raw.platform !== "ios") return { ok: false };
  if (typeof raw.env !== "string" || !isPushEnv(raw.env)) return { ok: false };
  const env: PushEnvName = raw.env;
  return {
    ok: true,
    value: {
      installId: raw.installId.toLowerCase(),
      token: raw.token.toLowerCase(),
      platform: "ios",
      env,
      enabled: true,
    },
  };
}

function parseInstallId(body: unknown): string | null {
  const raw = objectKeys(body);
  if (!raw) return null;
  for (const key of Object.keys(raw)) if (!UNREGISTER_FIELDS.has(key)) return null;
  if (typeof raw.installId !== "string" || !isInstallId(raw.installId)) return null;
  return raw.installId.toLowerCase();
}

async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 | 415 }> {
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { ok: false, status: 415 };
  const text = await request.text();
  if (text.length > BODY_MAX) return { ok: false, status: 413 };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, status: 400 };
  }
}

export async function handlePushRegister(request: Request, deps: RegisterDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed." });
  if (!deps.limiter.allow(`register:${clientIp(request)}`, deps.now())) return json(429, { ok: false, error: "Too many requests." });
  const body = await readBody(request);
  if (!body.ok) return json(body.status, { ok: false, error: body.status === 413 ? "Body too large." : body.status === 415 ? "Content-Type must be application/json." : "Invalid JSON." });
  const parsed = parseRegisterBody(body.value);
  if (!parsed.ok) return json(400, { ok: false, error: "Invalid registration." });
  if (!deps.envReady) return json(503, { ok: false, error: "Push registration is unavailable." });
  try {
    await deps.store.upsertToken(parsed.value);
  } catch {
    return json(502, { ok: false, error: "Registration failed." });
  }
  return json(200, { ok: true });
}

export async function handlePushUnregister(request: Request, deps: RegisterDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed." });
  if (!deps.limiter.allow(`unregister:${clientIp(request)}`, deps.now())) return json(429, { ok: false, error: "Too many requests." });
  const body = await readBody(request);
  if (!body.ok) return json(body.status, { ok: false, error: body.status === 413 ? "Body too large." : body.status === 415 ? "Content-Type must be application/json." : "Invalid JSON." });
  const installId = parseInstallId(body.value);
  if (!installId) return json(400, { ok: false, error: "Invalid registration." });
  if (!deps.envReady) return json(503, { ok: false, error: "Push registration is unavailable." });
  try {
    await deps.store.disableInstall(installId);
  } catch {
    return json(502, { ok: false, error: "Registration failed." });
  }
  return json(200, { ok: true });
}

function depsFromEnv(fetchImpl: typeof fetch, limiter: RateLimiter): RegisterDeps {
  const env = readSupabaseEnv(process.env);
  const store: PushStore = env.ok
    ? createSupabasePushStore(env, fetchImpl)
    : {
      upsertToken: async () => { throw new Error("Push storage request failed."); },
      disableInstall: async () => { throw new Error("Push storage request failed."); },
      disableToken: async () => { throw new Error("Push storage request failed."); },
    };
  return { store, envReady: env.ok, limiter, now: () => Date.now() };
}

export function handlePushRegisterRequest(request: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  return handlePushRegister(request, depsFromEnv(fetchImpl, registerLimiter));
}

export function handlePushUnregisterRequest(request: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  return handlePushUnregister(request, depsFromEnv(fetchImpl, unregisterLimiter));
}

export function methodNotAllowed(): Response {
  return json(405, { ok: false, error: "Method not allowed." });
}
