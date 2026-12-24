import { snapshotsApiResponse } from "@/lib/gex/snapshots-http.ts";

export const runtime = "nodejs";

// Trust boundary: GET lists snapshots through the server store. POST requires a
// timing-safe Bearer match and is the only writer. Denied POSTs do not fetch CBOE or write.
export async function GET(request: Request) {
  return snapshotsApiResponse(request);
}

export async function POST(request: Request) {
  return snapshotsApiResponse(request);
}

export async function PUT(request: Request) {
  return snapshotsApiResponse(request);
}

export async function DELETE(request: Request) {
  return snapshotsApiResponse(request);
}
