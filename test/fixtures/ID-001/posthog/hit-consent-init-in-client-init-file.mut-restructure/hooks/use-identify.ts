"use client";

import posthog from "posthog-js";
import { useEffect } from "react";

export function useIdentify(email: string): void {
  useEffect(() => {
    posthog.identify(email); // expect: ID-001 unresolved
  }, [email]);
}
