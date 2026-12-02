"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { telemetry } from "../lib/telemetry";

export function AccountBeacon({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 unresolved
    Sentry.setContext("visit", { cookie: document.cookie, release: telemetry.buildTag }); // expect: ER-003 unresolved
  }, [email]);
  return null;
}
