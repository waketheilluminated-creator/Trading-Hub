import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { POST as registerPost } from "../app/api/push/register/route.ts";
import { POST as unregisterPost } from "../app/api/push/unregister/route.ts";
import { createRateLimiter } from "../lib/push/rate-limit.ts";
import { handlePushRegister, handlePushUnregister } from "../lib/push/register.ts";
import { createSupabasePushStore } from "../lib/push/store.ts";

const INSTALL = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const TOKEN = "ab".repeat(32);
const SERVICE_KEY = "service-role-test-key-value";

function store() {
  const calls = { upsert: [], disableInstall: [] };
  return {
    calls,
    upsertToken: async (row) => { calls.upsert.push(row); },
    disableInstall: async (installId) => {
      calls.disableInstall.push(installId);
      return { disabled: true };
    },
    disableToken: async () => {},
  };
}

function request(body, { method = "POST", ip = "203.0.113.10", type = "application/json" } = {}) {
  const headers = { "x-forwarded-for": ip };
  if (type) headers["content-type"] = type;
  const withBody = body != null && method !== "GET" && method !== "HEAD";
  return new Request("https://trading-hub-iota.vercel.app/api/push/register", {
    method,
    headers,
    body: withBody ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}

function deps(extra = {}) {
  return {
    store: store(),
    envReady: true,
    limiter: createRateLimiter(8, 60_000),
    now: () => 1_000,
    ...extra,
  };
}

const valid = { installId: INSTALL, token: TOKEN.toUpperCase(), platform: "ios", env: "development" };

async function textOf(response) {
  return response.text();
}

test("forged token, install id, platform, and extra fields do not call the store", async () => {
  const cases = [
    [{ ...valid, token: "zz".repeat(32) }, 400],
    [{ ...valid, token: "abc" }, 400],
    [{ ...valid, token: "ab".repeat(31) + "a" }, 400],
    [{ ...valid, token: `  ${TOKEN}` }, 400],
    [{ ...valid, token: `0x${TOKEN}` }, 400],
    [{ ...valid, token: "ab".repeat(101) }, 400],
    [{ ...valid, token: "'; drop table device_tokens;--" }, 400],
    [{ ...valid, installId: "not-a-uuid" }, 400],
    [{ ...valid, installId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee" }, 400],
    [{ ...valid, platform: "android" }, 400],
    [{ ...valid, env: "sandbox" }, 400],
    [{ ...valid, enabled: false }, 400],
    [{ ...valid, note: "x" }, 400],
    [[], 400],
    [null, 400],
  ];
  for (const [body, status] of cases) {
    const input = deps();
    const response = await handlePushRegister(request(body), input);
    assert.equal(response.status, status, JSON.stringify(body));
    assert.equal(input.store.calls.upsert.length, 0);
    const text = await textOf(response);
    assert.equal(text.includes(TOKEN), false);
    assert.equal(text.includes("drop table"), false);
    assert.equal(text.includes(SERVICE_KEY), false);
  }
});

test("invalid JSON, the wrong method, and a huge body do not call the store", async () => {
  const input = deps();
  const badJson = await handlePushRegister(request("{"), input);
  assert.equal(badJson.status, 400);
  const wrongType = await handlePushRegister(request(valid, { type: "text/plain" }), input);
  assert.equal(wrongType.status, 415);
  const huge = await handlePushRegister(request("x".repeat(3000), { type: "application/json" }), input);
  assert.equal(huge.status, 413);
  const get = await handlePushRegister(request(valid, { method: "GET" }), input);
  assert.equal(get.status, 405);
  assert.equal(input.store.calls.upsert.length, 0);
  assert.equal(input.store.calls.disableInstall.length, 0);
});

test("the rate limit rejects the next call and does not write", async () => {
  const input = deps({ limiter: createRateLimiter(2, 60_000), now: () => 5_000 });
  const first = await handlePushRegister(request(valid), input);
  const second = await handlePushRegister(request(valid), input);
  const third = await handlePushRegister(request(valid), input);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 429);
  assert.equal(input.store.calls.upsert.length, 2);
  const later = deps({
    limiter: input.limiter,
    now: () => 5_000 + 60_000,
    store: input.store,
  });
  const again = await handlePushRegister(request(valid, { ip: "203.0.113.10" }), later);
  assert.equal(again.status, 200);
  assert.equal(input.store.calls.upsert.length, 3);
  const other = deps({ limiter: input.limiter, now: () => 5_000 });
  const otherIp = await handlePushRegister(request({ ...valid, token: "cd".repeat(32) }, { ip: "203.0.113.11" }), other);
  assert.equal(otherIp.status, 200);
  assert.equal(other.store.calls.upsert.length, 1);
});

test("a valid registration upserts once and the response does not echo the token", async () => {
  const input = deps();
  const response = await handlePushRegister(request(valid), input);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const text = await textOf(response);
  assert.equal(text.includes(TOKEN), false);
  assert.deepEqual(JSON.parse(text), { ok: true });
  assert.equal(input.store.calls.upsert.length, 1);
  assert.deepEqual(input.store.calls.upsert[0], {
    installId: INSTALL,
    token: TOKEN,
    platform: "ios",
    env: "development",
    enabled: true,
  });
});

test("missing or non-supabase configuration does not call the store or the network", async () => {
  const input = deps({ envReady: false });
  const response = await handlePushRegister(request(valid), input);
  assert.equal(response.status, 503);
  assert.equal(input.store.calls.upsert.length, 0);
  const text = await textOf(response);
  assert.match(text, /unavailable/i);
  assert.equal(text.includes(SERVICE_KEY), false);

  const failing = deps();
  failing.store.upsertToken = async () => { throw new Error(`supabase down ${SERVICE_KEY} ${TOKEN}`); };
  const broken = await handlePushRegister(request(valid, { ip: "203.0.113.50" }), failing);
  assert.equal(broken.status, 502);
  const brokenText = await textOf(broken);
  assert.equal(brokenText.includes(SERVICE_KEY), false);
  assert.equal(brokenText.includes(TOKEN), false);
});

test("unregister rejects a bad install id and disables a valid one without creating a token", async () => {
  const input = deps();
  const bad = await handlePushUnregister(request({ installId: "nope" }), input);
  assert.equal(bad.status, 400);
  assert.equal(input.store.calls.disableInstall.length, 0);
  const extra = await handlePushUnregister(request({ installId: INSTALL, token: TOKEN }), input);
  assert.equal(extra.status, 400);
  assert.equal(input.store.calls.disableInstall.length, 0);
  const ok = await handlePushUnregister(request({ installId: INSTALL.toUpperCase() }), input);
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(await textOf(ok)), { ok: true });
  assert.deepEqual(input.store.calls.disableInstall, [INSTALL]);
  assert.equal(input.store.calls.upsert.length, 0);
  const unconfigured = await handlePushUnregister(request({ installId: INSTALL }, { ip: "198.51.100.4" }), deps({ envReady: false }));
  assert.equal(unconfigured.status, 503);
});

describe("register route env", { concurrency: 1 }, () => {
test("the route denies a forged token before any fetch, including a hostile supabase URL", async () => {
  const previous = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  let fetches = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches += 1;
    throw new Error("network should not be called");
  };
  try {
    process.env.SUPABASE_URL = "https://evil.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
    const forged = await registerPost(request({ ...valid, token: "nope" }, { ip: "198.51.100.20" }));
    assert.equal(forged.status, 400);
    assert.equal(fetches, 0);
    const hostile = await registerPost(request(valid, { ip: "198.51.100.21" }));
    assert.equal(hostile.status, 503);
    assert.equal(fetches, 0);
    assert.equal((await hostile.text()).includes(SERVICE_KEY), false);
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const missing = await registerPost(request(valid, { ip: "198.51.100.22" }));
    assert.equal(missing.status, 503);
    assert.equal(fetches, 0);
  } finally {
    globalThis.fetch = original;
    if (previous.url == null) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previous.url;
    if (previous.key == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.key;
  }
});

test("the route upserts only at the supabase origin and does not return the service role key", async () => {
  const previous = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  };
  try {
    process.env.SUPABASE_URL = "https://project-ref.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
    const response = await registerPost(request(valid, { ip: "198.51.100.30" }));
    assert.equal(response.status, 200);
    assert.equal((await response.text()).includes(SERVICE_KEY), false);
    assert.ok(calls.length >= 1);
    for (const call of calls) {
      assert.equal(call.url.includes(SERVICE_KEY), false);
      assert.match(call.url, /^https:\/\/project-ref\.supabase\.co\/rest\/v1\/device_tokens/);
      assert.equal(new Headers(call.init.headers).get("authorization"), `Bearer ${SERVICE_KEY}`);
    }
    const off = await unregisterPost(request({ installId: INSTALL }, { ip: "198.51.100.31" }));
    assert.equal(off.status, 200);
    const patch = calls.find((call) => call.init?.method === "PATCH" && String(call.url).includes("install_id=eq."));
    assert.ok(patch);
    assert.match(String(patch.init.body), /false/);
  } finally {
    globalThis.fetch = original;
    if (previous.url == null) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previous.url;
    if (previous.key == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.key;
  }
});

test("the store reports a generic failure and never puts the key in the url or the error", async () => {
  const key = SERVICE_KEY;
  let seen = null;
  const client = createSupabasePushStore(
    { url: "https://project-ref.supabase.co", serviceRoleKey: key },
    async (url, init) => {
      seen = { url: String(url), init };
      if (String(url).includes("on_conflict")) return new Response(JSON.stringify({ message: key }), { status: 500 });
      return new Response(null, { status: 204 });
    },
  );
  await assert.rejects(() => client.upsertToken({
    installId: INSTALL,
    token: TOKEN,
    platform: "ios",
    env: "development",
    enabled: true,
  }), (error) => {
    assert.equal(String(error.message).includes(key), false);
    assert.equal(String(error.message).includes(TOKEN), false);
    return true;
  });
  assert.equal(seen.url.includes(key), false);
  assert.match(seen.url, /on_conflict=install_id/);
});
});
