"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { BUILD_TAG } from "./telemetry-start";

export function AccountBeacon({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 unresolved
    Sentry.setContext("visit", { cookie: document.cookie, release: BUILD_TAG }); // expect: ER-003 unresolved
  }, [email]);
  return null;
}
