"use client";

import { bootMonitoring } from "../lib/monitoring";

export function Monitor() {
  bootMonitoring();
  return null;
}
