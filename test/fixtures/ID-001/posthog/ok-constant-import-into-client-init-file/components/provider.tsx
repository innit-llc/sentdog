"use client";

import { startAnalytics } from "../lib/analytics";

export function Provider() {
  startAnalytics();
  return null;
}
