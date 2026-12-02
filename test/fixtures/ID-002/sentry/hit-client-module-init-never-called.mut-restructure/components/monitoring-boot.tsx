"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export const MONITORING_RELEASE = "2026.11";

export function MonitoringBoot() {
  useEffect(() => {
    Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", release: MONITORING_RELEASE });
  }, []);
  return null;
}

export default MonitoringBoot;
