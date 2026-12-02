"use client";

import { bootMonitoring } from "../lib/monitoring";

export default function Monitor() {
  bootMonitoring();
  return null;
}
