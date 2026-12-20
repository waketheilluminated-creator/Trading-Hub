import type { NewsItem } from "./types.ts";

export function normalizeNewsTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.search = "";
    return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

export function dedupeNewsItems(items: NewsItem[]): NewsItem[] {
  const ranked = [...items].sort((a, b) => a.publishedAt - b.publishedAt || a.source.localeCompare(b.source));
  const seenTitle = new Set<string>();
  const seenUrl = new Set<string>();
  const kept: NewsItem[] = [];
  for (const item of ranked) {
    const titleKey = normalizeNewsTitle(item.title);
    const urlKey = canonicalUrl(item.url);
    if (!titleKey) continue;
    if (seenTitle.has(titleKey) || seenUrl.has(urlKey)) continue;
    seenTitle.add(titleKey);
    seenUrl.add(urlKey);
    kept.push(item);
  }
  return kept.sort((a, b) => b.publishedAt - a.publishedAt);
}
