import { handleLiqBreaksRequest } from "@/lib/liq-breaks-http.ts";

export const runtime = "nodejs";

const methodNotAllowed = () => Response.json({ ok: false, error: "Method not allowed." }, { status: 405, headers: { "cache-control": "no-store" } });

export const GET = (request: Request) => handleLiqBreaksRequest(request);
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
