import { candlesApiResponse } from "@/lib/gex/candles-http.ts";

export const runtime = "nodejs";

// Trust boundary: GET /api/gex/candles validates a 1–6 letter symbol and fetches
// only the hardcoded Yahoo Finance chart URL. Forged url/host/feed params return 400.
export async function GET(request: Request) {
  return candlesApiResponse(request);
}

export async function POST(request: Request) {
  return candlesApiResponse(request);
}

export async function PUT(request: Request) {
  return candlesApiResponse(request);
}

export async function DELETE(request: Request) {
  return candlesApiResponse(request);
}
