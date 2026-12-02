"use client";

import * as Sentry from "@sentry/nextjs";
import type { ReactNode } from "react";

Sentry.init({ dsn: "https://public@o1.ingest.example.io/2" });

export function CrashBoundary({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
