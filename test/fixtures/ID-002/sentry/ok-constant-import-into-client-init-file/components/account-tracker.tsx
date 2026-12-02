"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export function AccountTracker({ accountId, plan }: { accountId: string; plan: string }) {
  useEffect(() => {
    Sentry.setUser({ id: accountId });
    Sentry.setTag("plan", plan);
  }, [accountId, plan]);
  return null;
}
