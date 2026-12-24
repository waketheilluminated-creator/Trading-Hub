export type SnapshotSlot = "open" | "midday" | "close" | "adhoc";

export type EtWindowResult =
  | { ok: true; slot: Exclude<SnapshotSlot, "adhoc">; etDate: string; etMinutes: number }
  | { ok: false; reason: string; etDate: string; etMinutes: number; weekday: string };

const SLOTS: Array<{ slot: Exclude<SnapshotSlot, "adhoc">; minutes: number }> = [
  { slot: "open", minutes: 9 * 60 + 45 },
  { slot: "midday", minutes: 12 * 60 },
  { slot: "close", minutes: 16 * 60 + 15 },
];
const WINDOW_MINUTES = 8;

type EtParts = {
  weekday: string;
  year: string;
  month: string;
  day: string;
  hour: number;
  minute: number;
};

export function etParts(nowMs: number): EtParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    weekday: read("weekday"),
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: Number(read("hour")),
    minute: Number(read("minute")),
  };
}

export function etDateString(nowMs: number): string {
  const parts = etParts(nowMs);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function evaluateEtSnapshotWindow(nowMs: number): EtWindowResult {
  const parts = etParts(nowMs);
  const etDate = `${parts.year}-${parts.month}-${parts.day}`;
  const etMinutes = parts.hour * 60 + parts.minute;
  const weekday = parts.weekday;
  if (weekday === "Sat" || weekday === "Sun") {
    return { ok: false, reason: "Snapshots run on trading weekdays only.", etDate, etMinutes, weekday };
  }
  for (const slot of SLOTS) {
    if (Math.abs(etMinutes - slot.minutes) <= WINDOW_MINUTES) {
      return { ok: true, slot: slot.slot, etDate, etMinutes };
    }
  }
  return { ok: false, reason: "Outside the 09:45 / 12:00 / 16:15 ET snapshot windows.", etDate, etMinutes, weekday };
}

export function addCalendarDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function fridayOfEtWeek(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = utc.getUTCDay(); // 0 Sun .. 6 Sat; ISO date is timezone-free calendar
  const delta = weekday === 0 ? -2 : weekday === 6 ? -1 : 5 - weekday;
  return addCalendarDays(isoDate, delta);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}
