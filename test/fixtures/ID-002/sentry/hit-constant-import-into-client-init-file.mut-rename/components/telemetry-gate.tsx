"use client";

import { bootTelemetry } from "../lib/telemetry";

export function TelemetryGate() {
  bootTelemetry();
  return null;
}
