import { decodeNewsEntities, sanitizeNewsText, sanitizeNewsUrl } from "./sanitize.ts";
import type { ParsedFeedItem } from "./types.ts";

export type SecEdgarItem = ParsedFeedItem & {
  company: string;
  cik: string | null;
  form: string;
};

export type BweNewsFrame = ParsedFeedItem & {
  coins: string[];
};

function tagText(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeNewsEntities(match[1]).trim() : "";
}

function attr(block: string, tag: string, name: string): string {
  const tags = block.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) ?? [];
  for (const open of tags) {
    const found = open.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"));
    if (found) return decodeNewsEntities(found[1]).trim();
  }
  return "";
}

function itemLink(block: string): string | null {
  const alternate = [...block.matchAll(/<link\b[^>]*>/gi)]
    .map((match) => match[0])
    .find((open) => /rel\s*=\s*["']alternate["']/i.test(open) || !/rel\s*=/i.test(open));
  if (alternate) {
    const href = alternate.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (href) return sanitizeNewsUrl(href[1]);
  }
  const textLink = tagText(block, "link");
  if (textLink) return sanitizeNewsUrl(textLink);
  const guid = tagText(block, "guid");
  return sanitizeNewsUrl(guid);
}

function parseTime(value: string): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function blocks(xml: string, tag: string): string[] {
  return xml.match(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi")) ?? [];
}

function toParsedItem(titleRaw: string, url: string | null, publishedRaw: string): ParsedFeedItem | null {
  const title = sanitizeNewsText(titleRaw, 240);
  if (!title || !url) return null;
  return { title, url, publishedAt: parseTime(publishedRaw) };
}

export function parseRssOrAtom(xml: string): ParsedFeedItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const rssItems = blocks(xml, "item");
  const atomItems = rssItems.length ? [] : blocks(xml, "entry");
  const rows = rssItems.length ? rssItems : atomItems;
  const items: ParsedFeedItem[] = [];
  for (const block of rows) {
    const parsed = toParsedItem(
      tagText(block, "title"),
      itemLink(block),
      tagText(block, "pubDate") || tagText(block, "updated") || tagText(block, "published") || tagText(block, "dc:date"),
    );
    if (parsed) items.push(parsed);
  }
  return items;
}

export function parseSecEdgarAtom(xml: string): SecEdgarItem[] {
  const items: SecEdgarItem[] = [];
  for (const block of blocks(xml, "entry")) {
    const form = (attr(block, "category", "term") || tagText(block, "category") || "").toUpperCase();
    const title = sanitizeNewsText(tagText(block, "title"), 240);
    if (!title) continue;
    const resolvedForm = form || (title.startsWith("8-K") ? "8-K" : "");
    if (resolvedForm !== "8-K" && !/^8-K\b/i.test(title)) continue;
    const url = itemLink(block);
    if (!url) continue;
    const companyMatch = title.match(/^8-K(?:\/A)?\s+-\s+(.+?)\s+\((\d{6,10})\)/i);
    items.push({
      title,
      url,
      publishedAt: parseTime(tagText(block, "updated") || tagText(block, "published")),
      company: companyMatch?.[1]?.trim() || title,
      cik: companyMatch?.[2] ?? null,
      form: "8-K",
    });
  }
  return items;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

export function parseBinanceAnnouncements(payload: unknown): ParsedFeedItem[] {
  const root = asRecord(payload);
  const data = asRecord(root?.data) ?? root;
  const catalogs = Array.isArray(data?.catalogs) ? data.catalogs : [];
  const articles = Array.isArray(data?.articles) ? data.articles : catalogs.flatMap((catalog) => {
    const row = asRecord(catalog);
    return Array.isArray(row?.articles) ? row.articles : [];
  });
  const items: ParsedFeedItem[] = [];
  for (const article of articles) {
    const row = asRecord(article);
    if (!row) continue;
    const title = sanitizeNewsText(row.title, 240);
    const code = typeof row.code === "string" ? row.code.trim() : "";
    if (!title || !/^[A-Za-z0-9_-]{4,80}$/.test(code)) continue;
    const published = typeof row.releaseDate === "number" ? row.releaseDate : Date.parse(String(row.releaseDate ?? ""));
    items.push({
      title,
      url: `https://www.binance.com/en/support/announcement/${code}`,
      publishedAt: Number.isFinite(published) ? published : null,
    });
  }
  return items;
}

export function parseUpbitAnnouncements(payload: unknown): ParsedFeedItem[] {
  const root = asRecord(payload);
  const data = asRecord(root?.data) ?? root;
  const notices = Array.isArray(data?.notices) ? data.notices : [];
  const items: ParsedFeedItem[] = [];
  for (const notice of notices) {
    const row = asRecord(notice);
    if (!row) continue;
    const title = sanitizeNewsText(row.title, 240);
    const id = typeof row.id === "number" ? String(row.id) : typeof row.id === "string" ? row.id.trim() : "";
    if (!title || !/^\d{1,12}$/.test(id)) continue;
    items.push({
      title,
      url: `https://upbit.com/service_center/notice?id=${id}`,
      publishedAt: parseTime(String(row.listed_at ?? row.first_listed_at ?? "")),
    });
  }
  return items;
}

export function parseBweNewsFrame(raw: string): BweNewsFrame | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "pong" || trimmed === "ping") return null;
  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const row = asRecord(payload);
  if (!row) return null;
  const title = sanitizeNewsText(row.news_title ?? row.title, 240);
  const url = sanitizeNewsUrl(row.url);
  if (!title || !url) return null;
  const timestamp = typeof row.timestamp === "number" ? row.timestamp : Number(row.timestamp);
  const publishedAt = Number.isFinite(timestamp) ? (timestamp < 1e12 ? timestamp * 1000 : timestamp) : null;
  const coins = Array.isArray(row.coins_included)
    ? row.coins_included.filter((coin): coin is string => typeof coin === "string").map((coin) => coin.toUpperCase())
    : [];
  return { title, url, publishedAt, coins };
}
