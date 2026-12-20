import { newsApiResponse } from "@/lib/news/aggregate.ts";

// Trust boundary: GET /api/news fetches only the hardcoded NEWS_FEED_ALLOWLIST.
// Query params such as url, feed, admin, role, or entitled are ignored and never fetched.
export async function GET(request: Request) {
  return newsApiResponse(request);
}

export async function POST(request: Request) {
  return newsApiResponse(request);
}
