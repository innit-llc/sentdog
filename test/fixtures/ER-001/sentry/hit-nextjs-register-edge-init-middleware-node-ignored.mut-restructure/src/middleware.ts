import { NextResponse, type NextRequest } from "next/server";

export const config = { matcher: ["/account/:path*"], runtime: "nodejs" };

export function middleware(request: NextRequest) {
  return request.cookies.has("session") ? NextResponse.next() : NextResponse.redirect(new URL("/login", request.url));
}
