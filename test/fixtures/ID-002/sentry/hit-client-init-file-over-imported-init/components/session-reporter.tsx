"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { MONITORING_RELEASE } from "../lib/monitoring";

export function SessionReporter({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 code
    Sentry.setContext("session", { cookie: document.cookie, release: MONITORING_RELEASE }); // expect: ER-003 code
  }, [email]);
  return null;
}
