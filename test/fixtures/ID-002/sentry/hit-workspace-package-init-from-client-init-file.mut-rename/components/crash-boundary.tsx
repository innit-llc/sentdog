"use client";

import * as Sentry from "@sentry/nextjs";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/2" });

export function CrashBoundary() {
  return null;
}
