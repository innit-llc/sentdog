import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const trace = request.headers.get("x-request-trace") ?? crypto.randomUUID();
  const response = NextResponse.next();
  response.headers.set("x-request-trace", trace);
  return response;
}
