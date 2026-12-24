import type { Metadata } from "next";
import { GexView } from "./gex-view";

export const metadata: Metadata = {
  title: "GEX — Trading Hub",
  description: "US equity and index gamma exposure from the CBOE delayed option chain, with strike ladder, expiry breakdown, and snapshot replay.",
};

export default function GexPage() {
  return <GexView />;
}
