// Finding fingerprints.
//
// The finding id formula: "fp_" + the first 16 hex digits of
// sha256(ruleId + "|" + file + "|" + the line with every whitespace run collapsed to one space and
// trimmed), so the id stays the same for the same rule, file and line across runs.

import { createHash } from "node:crypto";

export function fingerprint(ruleId: string, file: string, lineText: string): string {
  const h = createHash("sha256")
    .update(`${ruleId}|${file}|${lineText.replace(/\s+/g, " ").trim()}`)
    .digest("hex");
  return `fp_${h.slice(0, 16)}`;
}
