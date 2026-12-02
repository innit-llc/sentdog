"use client";

import * as Monitoring from "@sentry/nextjs";
import { useEffect, type ReactNode } from "react";

export function MemberProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const member = { id: "a1", email: String(globalThis.accountEmail) };
    Monitoring.setUser({ id: member.id, email: member.email }); // expect: ID-002 code
  }, []);
  return <>{children}</>;
}
