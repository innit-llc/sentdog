"use client";

import { useEffect, type ReactNode } from "react";
import { bootBrowserTelemetry, noteMember } from "../lib/telemetry-browser";

export function TelemetryShell({ children }: { children: ReactNode }) {
  useEffect(() => {
    bootBrowserTelemetry();
    noteMember({ id: "a1", email: String(globalThis.accountEmail) });
  }, []);
  return <>{children}</>;
}
