import { handlePushUnregisterRequest, methodNotAllowed } from "../../../../lib/push/register.ts";

export const runtime = "nodejs";

export const POST = (request: Request) => handlePushUnregisterRequest(request);
export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
