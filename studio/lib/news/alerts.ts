import type { NewsAlertRule, NewsItem } from "./types.ts";

export const NEWS_ALERTS_STORAGE_KEY = "th-news-alerts-v1";

export function parseNewsAlertStore(raw: unknown): NewsAlertRule[] {
  const rows = Array.isArray(raw) ? raw : [];
  const rules: NewsAlertRule[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const value = row as Record<string, unknown>;
    const kind = value.kind === "ticker" || value.kind === "keyword" ? value.kind : null;
    const text = typeof value.value === "string" ? value.value.trim() : "";
    const id = typeof value.id === "string" && value.id.trim() ? value.id.trim() : "";
    if (!kind || !text || !id) continue;
    rules.push({
      id,
      kind,
      value: kind === "ticker" ? text.toUpperCase() : text,
      enabled: value.enabled !== false,
    });
  }
  return rules;
}

export function matchNewsAlerts(item: NewsItem, rules: NewsAlertRule[]): NewsAlertRule[] {
  const title = item.title.toLowerCase();
  const tickers = new Set(item.tickers.map((ticker) => ticker.symbol.toUpperCase()));
  return rules.filter((rule) => {
    if (!rule.enabled) return false;
    if (rule.kind === "ticker") return tickers.has(rule.value.toUpperCase()) || title.includes(rule.value.toLowerCase());
    return title.includes(rule.value.toLowerCase());
  });
}

export const EMPTY_NEWS_ALERTS: NewsAlertRule[] = [];

const alertListeners = new Set<() => void>();
let cachedAlertRaw = "";
let cachedAlertRules: NewsAlertRule[] = EMPTY_NEWS_ALERTS;

export function readNewsAlerts(storage: Pick<Storage, "getItem"> | null): NewsAlertRule[] {
  if (!storage) return EMPTY_NEWS_ALERTS;
  try {
    return parseNewsAlertStore(JSON.parse(storage.getItem(NEWS_ALERTS_STORAGE_KEY) || "[]"));
  } catch {
    return EMPTY_NEWS_ALERTS;
  }
}

export function readClientNewsAlerts(): NewsAlertRule[] {
  if (typeof window === "undefined") return EMPTY_NEWS_ALERTS;
  try {
    const raw = window.localStorage.getItem(NEWS_ALERTS_STORAGE_KEY) || "[]";
    if (raw === cachedAlertRaw) return cachedAlertRules;
    cachedAlertRaw = raw;
    cachedAlertRules = parseNewsAlertStore(JSON.parse(raw));
    return cachedAlertRules;
  } catch {
    return EMPTY_NEWS_ALERTS;
  }
}

export function subscribeNewsAlerts(onChange: () => void): () => void {
  alertListeners.add(onChange);
  return () => { alertListeners.delete(onChange); };
}

export function writeNewsAlerts(storage: Pick<Storage, "setItem">, rules: NewsAlertRule[]): void {
  const next = parseNewsAlertStore(rules);
  storage.setItem(NEWS_ALERTS_STORAGE_KEY, JSON.stringify(next));
  cachedAlertRaw = JSON.stringify(next);
  cachedAlertRules = next;
  for (const listener of alertListeners) listener();
}
