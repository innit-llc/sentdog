"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import * as monitoring from "../lib/monitoring";

const MONITORING_RELEASE = monitoring.MONITORING_RELEASE;

function report(email: string) {
  Sentry.setUser({ email }); // expect: ID-002 unresolved
  Sentry.setContext("session", { cookie: document.cookie, release: MONITORING_RELEASE }); // expect: ER-003 unresolved
}

export function SessionReporter({ email }: { email: string }) {
  useEffect(() => report(email), [email]);
  return null;
}
