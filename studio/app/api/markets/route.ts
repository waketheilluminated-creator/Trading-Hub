import { handleMarketsGet } from "../../../lib/markets-catalog.ts";

export function GET(request: Request) {
  return handleMarketsGet(request);
}
