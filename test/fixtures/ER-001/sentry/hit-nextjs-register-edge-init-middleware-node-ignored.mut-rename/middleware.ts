import { NextResponse, type NextRequest } from "next/server";

export function middleware(incoming: NextRequest) {
  if (!incoming.cookies.has("session")) {
    return NextResponse.redirect(new URL("/login", incoming.url));
  }
  return NextResponse.next();
}

export const config = { runtime: "nodejs", matcher: ["/account/:path*"] };
