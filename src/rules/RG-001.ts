// RG-001: Data goes to a region other than the declared one (concern transport.region). Runs only when
// the configuration declares `requireRegion` (which region the product must keep data in is a fact
// about the product, asked of the user, never read from code).
//
// One finding per init that starts the SDK (startsSdk in CN-001.ts), read from the init's
// destination (computeDestination):
// - the vendor's cloud in a region the knowledge base verifies: reported when that region differs
//   from the declared one, with the certainty of what decided the host (a value written in code, a
//   URL-shaped key written in code, or the default host of the SDK version in use); nothing when it
//   is the same;
// - a host the knowledge base does not verify the region of, another host (a self-hosted install, a
//   relay or a proxy path), or a host the scan could not resolve: reported as "region: unknown" at
//   "unresolved", never failing CI;
// - a host that is one value of the setting beside another the scan cannot read (Destination
//   `conditional`: `process.env.X || "<literal>"`): reported at "unresolved" whatever the literal's
//   region, since the region actually used is not visible from code.
// Regions are compared by their leading region code ("EU", "US"; digits after the letters ignored).
// A declared value that is not such a code, or a code the knowledge base names for none of the
// vendor's regions, cannot be compared: "unresolved". A later call tied to no init, an integration
// and a snippet inside a string send nothing by themselves and are skipped. Gates and reach are
// applied by buildFindings.

import { weakest } from "../effective/certainty.ts";
import { vendorOf } from "../kb/lookup.ts";
import type { Certainty, Concern, EffectiveSetting, FileFacts, KbVendor, ProvenanceEntry, ResolvedInit, Rule, RuleHit, RuleInput, SourceLocation } from "../types.ts";
import { at, declaredFact, settingMessage, settingOf, startsSdk } from "./core.ts";

type CodeEntry = Extract<ProvenanceEntry, { kind: "code" }>;

const PROXY_THEN_REGION: readonly Concern[] = ["transport.proxy", "transport.region"];

/** The leading region code of a label ("EU", "US (replay)", "EU1 Germany" -> "eu"), or null. */
export function regionCode(label: string): string | null {
  const m = /^([A-Za-z]{2})\d*(?![A-Za-z])/.exec(label.trim());
  return m === null ? null : (m[1] as string).toLowerCase();
}

/** The declared region as a code ("eu", "EU", "eu1" -> "eu"), or null when it is not one. */
function declaredCode(value: string): string | null {
  const m = /^([a-z]{2})\d*$/.exec(value.trim().toLowerCase());
  return m === null ? null : (m[1] as string);
}

/** The region codes of the vendor's regions the knowledge base verifies. */
function vendorCodes(vendor: KbVendor | null): Set<string> {
  const out = new Set<string>();
  for (const r of vendor?.regions ?? []) {
    if (r.status === "unverified") continue;
    const c = regionCode(r.region);
    if (c !== null) out.add(c);
  }
  return out;
}

/** Code values of the setting's own options (a gate's evidence in the provenance is not one). */
function codeEntries(setting: EffectiveSetting | null): CodeEntry[] {
  const own = new Set(setting?.options ?? []);
  return (setting?.provenance ?? [])
    .filter((p): p is CodeEntry => p.kind === "code" && p.absent !== true && own.has(p.optionId))
    .sort((a, b) => a.location.startLine - b.location.startLine || a.location.startColumn - b.location.startColumn);
}

function sameStart(a: SourceLocation, b: SourceLocation): boolean {
  return a.file === b.file && a.startLine === b.startLine && a.startColumn === b.startColumn;
}

/** Whether the key-shaped literal at `l` is the fallback of an environment read (facts). */
function isEnvFallbackAt(facts: readonly FileFacts[], l: SourceLocation): boolean {
  return facts.find((f) => f.file === l.file)?.keyStrings.some((k) => k.isEnvFallback && sameStart(k.location, l)) ?? false;
}

interface Source {
  /** The setting a finding carries (transport.region when the vendor has it, else the deciding one). */
  setting: EffectiveSetting | null;
  certainty: Certainty;
  location: SourceLocation;
  /** What decided the host, in words, when it is not the setting's own provenance. */
  note: string | null;
}

/**
 * What decided the init's host, in the order computeDestination reads it: a proxy or region option
 * written in code, a URL-shaped key written in code, the default host of the version in use.
 */
function sourceOf(input: RuleInput, init: ResolvedInit): Source {
  const region = settingOf(init, "transport.region");
  for (const concern of PROXY_THEN_REGION) {
    const s = settingOf(init, concern);
    const code = codeEntries(s);
    if (s !== null && code[0] !== undefined) {
      const certainty = s.state === "unknown" ? "unresolved" : s.certainty;
      return { setting: s, certainty, location: code[0].location, note: null };
    }
  }
  const key = settingOf(init, "key.embedded");
  const keyCode = codeEntries(key);
  if (key !== null && keyCode[0] !== undefined) {
    // One literal, with no other value the key can take: the host is the literal's.
    const single = keyCode.length === 1 && !key.provenance.some((p) => p.kind === "unresolved") && !isEnvFallbackAt(input.facts, keyCode[0].location);
    const note = single
      ? `The host is read from the key written at ${at(keyCode[0].location)}`
      : `The host is read from the key at ${at(keyCode[0].location)}, which can also take another value (an environment variable or an expression)`;
    return { setting: region ?? key, certainty: single ? "code" : "unresolved", location: keyCode[0].location, note };
  }
  if (region !== null && region.provenance.some((p) => p.kind === "kb-default")) {
    return { setting: region, certainty: region.state === "unknown" ? "unresolved" : region.certainty, location: init.site.location, note: null };
  }
  return { setting: region, certainty: "unresolved", location: init.site.location, note: null };
}

/** Sites the scan recognised by a name it could not trace, or kept from the per-file reading only. */
function weakSite(init: ResolvedInit): boolean {
  return init.site.untracedImport !== undefined || init.site.floorKept === true || init.enablement.sdk === "unknown";
}

export const RG_001: Rule = {
  id: "RG-001",
  title: "Data goes to a region other than the declared one",
  checkTitle: "Data may go to a region other than the declared one",
  concern: "transport.region",
  severity: "error",
  experimental: false,
  looksAt: "The host each init sends to (an option written in code, a URL-shaped key, or the SDK's default host) and the region the knowledge base records for it, compared with the region the configuration declares; only when the configuration declares one.",
  why: "Where the vendor stores the data decides which rules apply to it and who can be asked for it; a host in another region than the one the product promises moves every event, recording and identifier there.",
  remediation: "Point the SDK at the declared region's host (the region option, or the key or DSN of a project created in that region), or change the declared region if the product does not need it.",
  sends: "Sends events, recordings and identifiers to {vendor} in a region other than the declared one",
  evaluate(input) {
    const declared = input.config.declared.requireRegion;
    if (declared === null) return [];
    const why = declaredFact(input, "requireRegion", declared.value, declared.line);
    const want = declaredCode(declared.value);
    const out: RuleHit[] = [];
    for (const init of input.inits) {
      if (!startsSdk(init, input.kb)) continue;
      const dest = init.destination;
      const src = sourceOf(input, init);
      const base = { ruleId: RG_001.id, initId: init.site.id, vendor: init.site.vendor, concern: RG_001.concern, severity: RG_001.severity, effective: src.setting };
      const own = src.setting === null ? { facts: [] as string[], inferences: [] as { text: string; certainty: Certainty }[] } : settingMessage(src.setting);
      const facts = [why, ...(src.note === null ? [] : [src.note]), ...own.facts];
      const unknown = (text: string): RuleHit => ({
        ...base,
        certainty: "unresolved",
        location: src.location,
        message: { facts, inferences: [...own.inferences, { text, certainty: "unresolved" }] },
      });
      if (dest.kind === "unknown") {
        out.push(unknown("Region: unknown. The host this init sends to could not be resolved from code"));
        continue;
      }
      if (dest.kind === "other-host") {
        out.push(
          unknown(
            dest.host === null
              ? "Region: unknown. Data goes to a path on the app's own host (a proxy); where the proxy forwards it is not visible from code"
              : `Region: unknown. Data goes to ${dest.host}, a host the knowledge base does not list for this vendor (a self-hosted install, a relay or a proxy); its region is not visible from code`,
          ),
        );
        continue;
      }
      const label = dest.region;
      const code = label === "unknown" ? null : regionCode(label);
      if (code === null) {
        out.push(unknown(`Region: unknown. The knowledge base does not verify the region of ${dest.host ?? "this host"}`));
        continue;
      }
      if (want === null) {
        out.push(unknown(`The declared region "${declared.value}" is not a region code the scan can compare; data goes to ${dest.host ?? "the vendor's cloud"} (${label})`));
        continue;
      }
      if (!vendorCodes(vendorOf(input.kb, init.site.vendor)).has(want)) {
        out.push(unknown(`The knowledge base names no ${want.toUpperCase()} region for this vendor; data goes to ${dest.host ?? "the vendor's cloud"} (${label})`));
        continue;
      }
      if (dest.conditional === true) {
        // The literal is one value of the host; another the scan cannot read may replace it
        // (`process.env.X || "<literal>"`), so the region is not a fact whichever region the literal's is.
        const verdict = code === want ? `in the declared region (${label})` : `in the vendor's ${label} region, not ${declared.value}`;
        out.push(unknown(`The host written in code, ${dest.host ?? "the vendor's cloud"}, is ${verdict}; another value set at run time can replace it, and where that one sends is not visible from code`));
        continue;
      }
      if (code === want) continue;
      const certainty = weakSite(init) ? weakest(src.certainty, "unresolved") : src.certainty;
      const sent = `The knowledge base places ${dest.host ?? "this host"} in the vendor's ${label} region, not ${declared.value}`;
      out.push({ ...base, certainty, location: src.location, message: { facts, inferences: [...own.inferences, { text: sent, certainty }] } });
    }
    return out;
  },
};
