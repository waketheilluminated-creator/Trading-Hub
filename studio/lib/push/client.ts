/**
 * Per-install registration state kept in localStorage.
 * Server push active means this install already has a device token on the server,
 * so the page skips the local notification for a liquidation level.
 */
import { isApnsToken, isInstallId, type PushEnvName } from "./input.ts";

export const PUSH_INSTALL_KEY = "th-push-install-id";
export const PUSH_ACTIVE_KEY = "th-push-server-active";
/** Matches App.entitlements aps-environment. Switch this when that file switches to production. */
export const PUSH_CLIENT_ENV: PushEnvName = "development";

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type PushRegisterBody = {
  installId: string;
  token: string;
  platform: "ios";
  env: PushEnvName;
};

export type PushRegistrationDeps = {
  native: boolean;
  alertsEnabled: boolean;
  storage: StorageLike;
  permission: () => Promise<"granted" | "denied">;
  token: () => Promise<string>;
  post: (body: PushRegisterBody) => Promise<boolean>;
  randomUUID: () => string;
};

export function readServerPushActive(storage: { getItem(key: string): string | null } | null | undefined): boolean {
  try {
    return storage?.getItem(PUSH_ACTIVE_KEY) === "1";
  } catch {
    return false;
  }
}

export function shouldSkipLocalLiqNotification(serverPushActive: boolean): boolean {
  return serverPushActive;
}

function writeActive(storage: StorageLike, active: boolean): void {
  try {
    storage.setItem(PUSH_ACTIVE_KEY, active ? "1" : "0");
  } catch {
    /* private mode */
  }
}

function readInstallId(storage: StorageLike): string | null {
  try {
    const current = storage.getItem(PUSH_INSTALL_KEY);
    if (current && isInstallId(current)) return current.toLowerCase();
  } catch {
    return null;
  }
  return null;
}

function readOrCreateInstallId(storage: StorageLike, randomUUID: () => string): string {
  const current = readInstallId(storage);
  if (current) return current;
  const created = randomUUID().toLowerCase();
  try {
    storage.setItem(PUSH_INSTALL_KEY, created);
  } catch {
    /* the post still uses this id for the current attempt */
  }
  return created;
}

export async function runPushRegistration(deps: PushRegistrationDeps): Promise<"web" | "skipped" | "denied" | "rejected" | "failed" | "registered"> {
  if (!deps.native) return "web";
  if (!deps.alertsEnabled) return "skipped";
  let permission: "granted" | "denied";
  try {
    permission = await deps.permission();
  } catch {
    return "denied";
  }
  if (permission !== "granted") return "denied";
  let token = "";
  try {
    token = (await deps.token()).trim();
  } catch {
    return "failed";
  }
  if (!isApnsToken(token)) return "rejected";
  const body: PushRegisterBody = {
    installId: readOrCreateInstallId(deps.storage, deps.randomUUID),
    token: token.toLowerCase(),
    platform: "ios",
    env: PUSH_CLIENT_ENV,
  };
  let ok = false;
  try {
    ok = await deps.post(body);
  } catch {
    ok = false;
  }
  if (!ok) return "failed";
  writeActive(deps.storage, true);
  return "registered";
}

export async function disableStoredPush(deps: {
  storage: StorageLike;
  post: (installId: string) => Promise<boolean>;
}): Promise<void> {
  const installId = readInstallId(deps.storage);
  if (!installId) {
    writeActive(deps.storage, false);
    return;
  }
  let ok = false;
  try {
    ok = await deps.post(installId);
  } catch {
    ok = false;
  }
  if (ok) writeActive(deps.storage, false);
}
