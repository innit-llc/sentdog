// JSON output.
//
// Deterministic by construction: producers build objects in a fixed key order (the order of the
// interfaces in types.ts) and sort every array, so serialising is a plain stringify. No time, no
// absolute path, no colour.

import type { InventoryReport, ScanReport } from "../types.ts";

export function renderJson(report: ScanReport | InventoryReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
