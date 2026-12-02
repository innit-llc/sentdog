"use client";

import { setContext, setUser } from "@sentry/nextjs";
import { useEffect } from "react";

type Props = { email: string };

export function AccountTracker(props: Props) {
  const { email } = props;
  useEffect(() => {
    const visit = { cookie: document.cookie }; // expect: ER-003 unresolved
    setUser({ email }); // expect: ID-002 unresolved
    setContext("visit", visit);
  }, [email]);
  return null;
}
