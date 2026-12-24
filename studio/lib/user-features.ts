export const USER_FEATURES_KEY = "th-user-features-v1";

export type UserFeatures = {
  gex: boolean;
  newsShortcut: boolean;
};

export const DEFAULT_USER_FEATURES: UserFeatures = {
  gex: false,
  newsShortcut: true,
};

export function parseUserFeatures(raw: unknown): UserFeatures {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_USER_FEATURES };
  const row = raw as Record<string, unknown>;
  return {
    gex: row.gex === true,
    newsShortcut: row.newsShortcut !== false,
  };
}

export function readUserFeatures(storage: Pick<Storage, "getItem"> | null): UserFeatures {
  if (!storage) return { ...DEFAULT_USER_FEATURES };
  try {
    return parseUserFeatures(JSON.parse(storage.getItem(USER_FEATURES_KEY) || "null"));
  } catch {
    return { ...DEFAULT_USER_FEATURES };
  }
}

export function writeUserFeatures(storage: Pick<Storage, "setItem">, features: UserFeatures): void {
  storage.setItem(USER_FEATURES_KEY, JSON.stringify(parseUserFeatures(features)));
}

const EVENT = "th-user-features";
let cached: UserFeatures = { ...DEFAULT_USER_FEATURES };
let cachedRaw: string | null = null;

function refreshCache(): void {
  if (typeof window === "undefined") {
    cached = { ...DEFAULT_USER_FEATURES };
    cachedRaw = null;
    return;
  }
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(USER_FEATURES_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) return;
  cachedRaw = raw;
  cached = readUserFeatures(window.localStorage);
}

export function readClientUserFeatures(): UserFeatures {
  refreshCache();
  return cached;
}

export function subscribeUserFeatures(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => {
    cachedRaw = null;
    onChange();
  };
  window.addEventListener(EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function commitUserFeatures(next: UserFeatures): void {
  writeUserFeatures(window.localStorage, next);
  cachedRaw = null;
  window.dispatchEvent(new Event(EVENT));
}
