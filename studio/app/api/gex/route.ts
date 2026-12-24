import { gexApiResponse } from "@/lib/gex/http.ts";

export const runtime = "nodejs";

// Trust boundary: GET /api/gex validates a 1–6 letter symbol and fetches only the
// hardcoded CBOE delayed options URL. Forged url/host/feed params return 400 with zero fetches.
export async function GET(request: Request) {
  return gexApiResponse(request);
}

export async function POST(request: Request) {
  return gexApiResponse(request);
}

export async function PUT(request: Request) {
  return gexApiResponse(request);
}

export async function DELETE(request: Request) {
  return gexApiResponse(request);
}
