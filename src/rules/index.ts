// The rule registry. Every rule is one file, src/rules/<RULE-ID>.ts, exporting one Rule (contract in
// src/types.ts and ARCHITECTURE.md "Rules"); register it here, once. The registry is sorted by rule
// id, and `scan` runs the rules in this order (findings are sorted afterwards, so the order never
// shows in the output). A rule looks only at RuleInput and never names a vendor
// (test:rule-vendor-free).

import type { Rule } from "../types.ts";
import { AI_001 } from "./AI-001.ts";
import { AC_001 } from "./AC-001.ts";
import { AC_002 } from "./AC-002.ts";
import { CN_001 } from "./CN-001.ts";
import { CN_003 } from "./CN-003.ts";
import { CN_010 } from "./CN-010.ts";
import { ER_001 } from "./ER-001.ts";
import { ER_002 } from "./ER-002.ts";
import { ER_003 } from "./ER-003.ts";
import { ER_004 } from "./ER-004.ts";
import { ER_005 } from "./ER-005.ts";
import { ER_006 } from "./ER-006.ts";
import { ID_001 } from "./ID-001.ts";
import { ID_002 } from "./ID-002.ts";
import { ID_003 } from "./ID-003.ts";
import { RG_001 } from "./RG-001.ts";
import { SH_001 } from "./SH-001.ts";
import { SH_002 } from "./SH-002.ts";
import { SH_003 } from "./SH-003.ts";
import { SR_001 } from "./SR-001.ts";
import { SR_002 } from "./SR-002.ts";
import { SR_003 } from "./SR-003.ts";
import { SR_004 } from "./SR-004.ts";
import { SR_005 } from "./SR-005.ts";
import { SR_006 } from "./SR-006.ts";
import { SR_007 } from "./SR-007.ts";
import { SR_008 } from "./SR-008.ts";
import { SR_009 } from "./SR-009.ts";
import { SR_020 } from "./SR-020.ts";
import { SR_021 } from "./SR-021.ts";
import { SR_030 } from "./SR-030.ts";
import { SR_031 } from "./SR-031.ts";
import { SR_032 } from "./SR-032.ts";
import { SR_033 } from "./SR-033.ts";

const ALL: readonly Rule[] = [
  AC_001,
  AC_002,
  AI_001,
  CN_001,
  CN_003,
  CN_010,
  ER_001,
  ER_002,
  ER_003,
  ER_004,
  ER_005,
  ER_006,
  ID_001,
  ID_002,
  ID_003,
  RG_001,
  SH_001,
  SH_002,
  SH_003,
  SR_001,
  SR_002,
  SR_003,
  SR_004,
  SR_005,
  SR_006,
  SR_007,
  SR_008,
  SR_009,
  SR_020,
  SR_021,
  SR_030,
  SR_031,
  SR_032,
  SR_033,
];

export const RULES: readonly Rule[] = [...ALL].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The rule with this id (case-insensitive), or null. */
export function ruleById(id: string): Rule | null {
  const want = id.trim().toUpperCase();
  return RULES.find((r) => r.id === want) ?? null;
}
