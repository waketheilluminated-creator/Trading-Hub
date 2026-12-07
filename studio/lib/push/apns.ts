/**
 * APNs provider JWT (ES256) and the HTTP/2 request the watcher sends.
 * The private key stays in memory for the signature and is not copied into the token.
 */
import { isPushEnv, type PushEnvName } from "./input.ts";

export type ApnsPushRequest = {
  url: string;
  headers: Record<string, string>;
  body: string;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function normalizePem(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.includes("\\n") ? trimmed.replaceAll("\\n", "\n") : trimmed;
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = normalizePem(pem).replace(/-----BEGIN [^-]+-----/g, "").replace(/-----END [^-]+-----/g, "").replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer.slice(0, bytes.byteLength);
}

export async function buildApnsJwt(input: {
  teamId: string;
  keyId: string;
  privateKeyPem: string;
  nowSeconds: number;
}): Promise<string> {
  const header = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "ES256", kid: input.keyId })));
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ iss: input.teamId, iat: input.nowSeconds })));
  const unsigned = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(input.privateKeyPem),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

export function apnsHost(env: PushEnvName): string {
  switch (env) {
    case "development":
      return "https://api.sandbox.push.apple.com";
    case "production":
      return "https://api.push.apple.com";
    default: {
      const neverEnv: never = env;
      return neverEnv;
    }
  }
}

export function apnsPushRequest(input: {
  env: PushEnvName;
  topic: string;
  deviceToken: string;
  jwt: string;
  message: string;
}): ApnsPushRequest {
  return {
    url: `${apnsHost(input.env)}/3/device/${input.deviceToken}`,
    headers: {
      authorization: `bearer ${input.jwt}`,
      "apns-topic": input.topic,
      "apns-push-type": "alert",
      "apns-priority": "10",
    },
    body: JSON.stringify({
      aps: {
        alert: { title: "Trading Hub", body: input.message },
        sound: "default",
      },
    }),
  };
}

export function shouldDisableToken(status: number, body: string): boolean {
  if (status === 410) return true;
  if (status !== 400) return false;
  return body.includes("BadDeviceToken");
}

export function parseApnsEnv(value: string | undefined): PushEnvName | null {
  if (!value || !isPushEnv(value)) return null;
  return value;
}
