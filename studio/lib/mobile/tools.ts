/**
 * Toolbar order shared by the mobile chart and the unit tests.
 * A missing MobileTool fails `satisfies` at compile time and the tools test at runtime.
 */
import type { MobileTool } from "./drawings.ts";

export type MobileToolSpec = {
  id: MobileTool;
  label: string;
  pointsNeeded: 0 | 1 | 2;
};

const SPECS = {
  select: { label: "Select drawing", pointsNeeded: 0 },
  rectangle: { label: "Rectangle", pointsNeeded: 2 },
  long: { label: "Long position", pointsNeeded: 2 },
  short: { label: "Short position", pointsNeeded: 2 },
  text: { label: "Text annotation", pointsNeeded: 1 },
  "trend-line": { label: "Trendline", pointsNeeded: 2 },
  "horizontal-line": { label: "Horizontal line", pointsNeeded: 1 },
  "horizontal-ray": { label: "Horizontal ray", pointsNeeded: 2 },
  "price-range": { label: "Price range", pointsNeeded: 2 },
  crosshair: { label: "Crosshair", pointsNeeded: 0 },
} as const satisfies Record<MobileTool, { label: string; pointsNeeded: 0 | 1 | 2 }>;

export const MOBILE_TOOLS: readonly MobileToolSpec[] = (Object.keys(SPECS) as MobileTool[]).map((id) => ({
  id,
  label: SPECS[id].label,
  pointsNeeded: SPECS[id].pointsNeeded,
}));

export function pointsNeeded(tool: MobileTool): 0 | 1 | 2 {
  const spec = MOBILE_TOOLS.find((item) => item.id === tool);
  if (!spec) throw new Error(`Missing mobile tool ${tool}`);
  return spec.pointsNeeded;
}
