// Shared setup for the eight decided-by kinds: one option of the autocapture.inputs concern whose
// risky value is `false`, unset in code unless a test sets it, with a verified default of `true`.

import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import type { DecidedByRule, EffectiveSetting, ResolvedValue, ToolConfig } from "../../src/types.ts";
import { config, declared, kbDefault, kbOf, lookupKey, option, site, v, vendor } from "./fakes.ts";

export function settingUnder(rule: DecidedByRule | null, code: ResolvedValue | null, cfg: ToolConfig = config(), extra: Record<string, ResolvedValue> = {}): EffectiveSetting {
  const opts = [
    option("maskInputs", "autocapture.inputs", {
      risky: [{ op: "equals", value: false }],
      defaults: [kbDefault("*", true)],
      dashboard: { canSet: rule === null || rule.kind !== "code-only", precedence: "", evidence: [], ...(rule === null ? {} : { rule }) },
    }),
    option("remoteId", "config.remote", { risky: [{ op: "non-empty" }], defaults: [kbDefault("*", null)] }),
  ];
  const kb = kbOf(vendor({ options: opts }));
  const s = site({ config: v.obj({ ...(code === null ? {} : { maskInputs: code }), ...extra }) });
  const key = lookupKey("2.0.0");
  const list = computeEffective(s, key, kb, cfg, computeEnablement(s, key, kb, cfg));
  return list.find((e) => e.concern === "autocapture.inputs") as EffectiveSetting;
}

export const exposedInCode = v.lit(false, 12);
export const protectedInCode = v.lit(true, 12);
export const declaredExposed = declared("acme", { maskInputs: ["false", 7] });
export const declaredProtected = declared("acme", { maskInputs: ["true", 7] });

export function summary(s: EffectiveSetting): [string, string, string] {
  return [s.state, s.certainty, s.decidedBy.winner];
}
