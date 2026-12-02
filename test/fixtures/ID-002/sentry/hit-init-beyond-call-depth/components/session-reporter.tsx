"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { STEP_TAG_6 } from "../lib/boot/step6";

export function SessionReporter({ email }: { email: string }) {
  useEffect(() => {
    Sentry.setUser({ email }); // expect: ID-002 unresolved
    Sentry.setContext("session", { cookie: document.cookie, release: STEP_TAG_6 }); // expect: ER-003 unresolved
  }, [email]);
  return null;
}
