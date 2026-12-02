"use client";

import { setUser } from "@sentry/nextjs";
import { useEffect, type ReactNode } from "react";

function reportAccount(account: { id: string; email: string }) {
  setUser({ id: account.id, email: account.email }); // expect: ID-002 code
}

export function AccountProvider({ children }: { children: ReactNode }) {
  useEffect(() => reportAccount({ id: "a1", email: String(globalThis.accountEmail) }), []);
  return <>{children}</>;
}
