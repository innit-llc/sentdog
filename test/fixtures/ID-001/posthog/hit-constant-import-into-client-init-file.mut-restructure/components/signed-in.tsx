"use client";

import posthog from "posthog-js";
import { useEffect } from "react";

function useIdentity(email: string): void {
  useEffect(() => {
    posthog.identify(email); // expect: ID-001 code
  }, [email]);
}

export function SignedIn({ email }: { email: string }) {
  useIdentity(email);
  return null;
}
