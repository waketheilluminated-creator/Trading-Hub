/**
 * Shared shape checks for a device token and an install id.
 * Safe to import from the client. No secrets and no network.
 */
const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const APNS_TOKEN = /^[0-9a-f]{64,200}$/i;

export type PushPlatform = "ios";
export type PushEnvName = "development" | "production";

export function isInstallId(value: string): boolean {
  return INSTALL_ID.test(value);
}

/** APNs device tokens are an even-length hex string, historically 64 characters. */
export function isApnsToken(value: string): boolean {
  return APNS_TOKEN.test(value) && value.length % 2 === 0;
}

export function isPushEnv(value: string): value is PushEnvName {
  return value === "development" || value === "production";
}
