const OCC = /^([A-Z0-9]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

export type OccContract = {
  root: string;
  expiry: string;
  type: "C" | "P";
  strike: number;
};

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseOccSymbol(raw: unknown): OccContract | null {
  if (typeof raw !== "string") return null;
  const match = OCC.exec(raw.trim().toUpperCase());
  if (!match) return null;
  const year = 2000 + Number(match[2]);
  const expiry = isoDate(year, Number(match[3]), Number(match[4]));
  if (!expiry) return null;
  const strike = Number(match[6]) / 1000;
  if (!(strike > 0) || !Number.isFinite(strike)) return null;
  const type = match[5] === "P" ? "P" : "C";
  return { root: match[1], expiry, type, strike };
}
