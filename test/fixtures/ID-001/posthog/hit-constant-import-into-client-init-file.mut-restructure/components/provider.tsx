"use client";

import { startAnalytics } from "../lib/analytics";

export default function Provider() {
  startAnalytics();
  return null;
}
