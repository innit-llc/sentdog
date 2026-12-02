"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { monitoring } from "../lib/monitoring";

export function SessionReporter({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 unresolved
    Sentry.setContext("session", { cookie: document.cookie, release: monitoring.release }); // expect: ER-003 unresolved
  }, [email]);
  return null;
}
