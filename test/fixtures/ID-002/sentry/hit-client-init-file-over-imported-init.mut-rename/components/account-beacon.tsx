"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { BUILD_TAG } from "../lib/telemetry";

export function AccountBeacon({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 code
    Sentry.setContext("visit", { cookie: document.cookie, build: BUILD_TAG }); // expect: ER-003 code
  }, [email]);
  return null;
}
