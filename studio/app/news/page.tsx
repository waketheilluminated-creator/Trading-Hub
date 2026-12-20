import type { Metadata } from "next";
import { NewsFlowView } from "./news-flow-view";

export const metadata: Metadata = {
  title: "News Flow — Trading Hub",
  description: "Standalone crypto and US equity news flow with headline-only items, ticker tags, filters, and keyword alerts.",
};

export default function NewsPage() {
  return <NewsFlowView />;
}
