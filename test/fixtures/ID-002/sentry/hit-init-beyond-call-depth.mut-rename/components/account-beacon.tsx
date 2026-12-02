"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { PHASE_LABEL_6 } from "../lib/startup/phase6";

export function AccountBeacon({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 unresolved
    Sentry.setContext("visit", { cookie: document.cookie, release: PHASE_LABEL_6 }); // expect: ER-003 unresolved
  }, [email]);
  return null;
}
