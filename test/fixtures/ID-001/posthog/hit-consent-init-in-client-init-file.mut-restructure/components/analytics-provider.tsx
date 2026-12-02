"use client";

import posthog from "posthog-js";
import { useEffect, type ReactNode } from "react";

function useAnalytics(): void {
  useEffect(() => {
    posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
  }, []);
}

export default function AnalyticsProvider({ children }: { children: ReactNode }) {
  useAnalytics();
  return <>{children}</>;
}
