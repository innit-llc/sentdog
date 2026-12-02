"use client";

import { startMetrics } from "../lib/metrics";

export function MetricsBoot() {
  startMetrics();
  return null;
}
