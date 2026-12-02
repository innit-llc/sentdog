"use client";

import { useEffect, type ReactNode } from "react";
import { startClientMonitoring, rememberAccount } from "../lib/monitoring-client";

export function MonitoringProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    startClientMonitoring();
    rememberAccount({ id: "a1", email: String(globalThis.accountEmail) });
  }, []);
  return <>{children}</>;
}
