export const GEX_KPI_HEIGHT_KEY = "th-gex-kpi-height-v1";
export const DEFAULT_GEX_KPI_HEIGHT = 82;
export const MIN_GEX_KPI_HEIGHT = 42;
export const MAX_GEX_KPI_HEIGHT = 180;
export const GEX_KPI_COMPACT_BELOW = 62;

export function clampGexKpiHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GEX_KPI_HEIGHT;
  return Math.min(MAX_GEX_KPI_HEIGHT, Math.max(MIN_GEX_KPI_HEIGHT, Math.round(value)));
}

export function isCompactGexKpi(height: number): boolean {
  return clampGexKpiHeight(height) < GEX_KPI_COMPACT_BELOW;
}

export function readGexKpiHeight(storage: Pick<Storage, "getItem"> | null): number {
  if (!storage) return DEFAULT_GEX_KPI_HEIGHT;
  try {
    return clampGexKpiHeight(Number(storage.getItem(GEX_KPI_HEIGHT_KEY) || String(DEFAULT_GEX_KPI_HEIGHT)));
  } catch {
    return DEFAULT_GEX_KPI_HEIGHT;
  }
}

export function writeGexKpiHeight(storage: Pick<Storage, "setItem">, height: number): void {
  storage.setItem(GEX_KPI_HEIGHT_KEY, String(clampGexKpiHeight(height)));
}
