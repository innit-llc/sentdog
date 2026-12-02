"use client";

import posthog from "posthog-js";
import { useEffect } from "react";

export function SignedIn({ accountId }: { accountId: string }) {
  useEffect(() => {
    posthog.identify(accountId);
  }, [accountId]);
  return null;
}
