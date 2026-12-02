"use client";

import * as Sentry from "@sentry/nextjs";

export const BUILD_TAG = "b-311";

export function bootTelemetry() {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", release: BUILD_TAG });
}
