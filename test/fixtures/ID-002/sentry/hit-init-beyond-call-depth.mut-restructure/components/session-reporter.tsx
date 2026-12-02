"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { STEP_TAG_6 } from "../lib/boot";

function report(email: string) {
  Sentry.setUser({ email }); // expect: ID-002 unresolved
  Sentry.setContext("session", { cookie: document.cookie, release: STEP_TAG_6 }); // expect: ER-003 unresolved
}

export function SessionReporter({ email }: { email: string }) {
  useEffect(() => report(email), [email]);
  return null;
}
