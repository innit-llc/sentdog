"use client";

import type { ReactNode } from "react";
import { CRASH_REPORTING } from "../lib/crash-reporting";

export default function ErrorShell({ children }: { children: ReactNode }) {
  return <div data-crash-reporting={CRASH_REPORTING}>{children}</div>;
}
