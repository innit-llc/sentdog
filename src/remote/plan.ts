// What `--resolve-remote` would GET, read from the scan alone (no request is made here).
//
// For each PostHog web setup: the project key and the hosts to ask, as posthog-js itself derives
// them (lib/src/utils/request-router.js in posthog-js 1.457.1: api_host trimmed, a trailing slash
// dropped, app.posthog.com read as us.i.posthog.com; a US or EU cloud host asks
// https://<region>-assets.i.posthog.com, any other host is asked itself; lib/src/remote-config.js:
// the path is /array/<key>/config).
//
// The key, in this order: a --posthog-token key tied to exactly this setup (the only key given for
// the only setup whose key holds no other `phc_` text the scan reaches, read for certain or not, or
// the same key the setup writes), the `phc_` text the
// setup writes as its key (the init's key argument or the provider's apiKey prop, directly or through
// one const of the same file: src/remote/key-chain.ts), then an environment variable read the same way
// (process.env.X, process.env["X"], import.meta.env.X) when it is set at scan time (only that one
// name is read). A key built by an expression, through another file or a fallback, or a key that
// cannot be tied to one setup, is not used, and the reason is kept for the outputs.
//
// The key is masked in every text made here (maskKey): the outputs go to CI logs and GitHub.

import type { RemoteSettings, RemoteSetupReport, ResolvedInit, ResolvedValue } from "../types.ts";
import { keyChainProblem, type ReadText } from "./key-chain.ts";

export const US_ASSETS = "https://us-assets.i.posthog.com";
export const EU_ASSETS = "https://eu-assets.i.posthog.com";

export interface RemotePlan {
  /** InitSite.id. */
  siteId: string;
  /** `<file>:<line>`, for the outputs. */
  setup: string;
  key: { value: string; from: "cli" | "code" | "env" } | null;
  /** Why no request is made, when none is. */
  reason: string | null;
  /** The bases to ask, in order (the first that answers wins). */
  bases: readonly string[];
}

const KEY_RE = /^phc_[A-Za-z0-9_-]+$/;

/** `phc_ab…yz`: the first six and the last two characters. */
export function maskKey(key: string): string {
  return key.length <= 10 ? `${key.slice(0, 4)}…` : `${key.slice(0, 6)}…${key.slice(-2)}`;
}

export function settingsUrl(base: string, key: string): string {
  return `${base}/array/${encodeURIComponent(key)}/config`;
}

export function maskedUrl(base: string, key: string): string {
  return `${base}/array/${maskKey(key)}/config`;
}

/** The setups the feature reads: PostHog's browser SDK (its server SDK records nothing). */
export function remoteSetups(inits: readonly ResolvedInit[]): ResolvedInit[] {
  // A later call tied to no init (InitSite.untiedCall) is listed as a site of its own, but it is no setup.
  return inits.filter((i) => i.site.vendor === "posthog" && i.site.package !== "posthog-node" && !i.site.inString && i.site.untiedCall !== true);
}

function property(config: ResolvedValue | null, name: string): ResolvedValue | undefined | null {
  if (config === null || config.kind !== "object") return null;
  return config.properties.find((p) => p.key === name)?.value;
}

/** True when the config may hold keys the scan cannot read (an unknown spread or computed key). */
function opaque(config: ResolvedValue | null): boolean {
  return config !== null && (config.kind !== "object" || config.opaque.length > 0);
}

/** The bases posthog-js would ask for this api_host (request-router.js), or null when it is not a URL. */
export function basesForHost(apiHost: string): string[] | null {
  let host = apiHost.trim().replace(/\/$/, "");
  if (host === "https://app.posthog.com") host = "https://us.i.posthog.com";
  if (/https:\/\/(app|us|us-assets)(\.i)?\.posthog\.com/i.test(host)) return [US_ASSETS];
  if (/https:\/\/(eu|eu-assets)(\.i)?\.posthog\.com/i.test(host)) return [EU_ASSETS];
  if (!/^https?:\/\/[^/\s]+/i.test(host)) return null;
  // A proxy or a self-hosted instance answers for the project itself; the clouds are asked after it.
  return [host, US_ASSETS, EU_ASSETS];
}

function basesOf(init: ResolvedInit, env: Readonly<Record<string, string | undefined>>): string[] {
  const v = property(init.site.config, "api_host");
  const either = [US_ASSETS, EU_ASSETS];
  if (v === undefined) return opaque(init.site.config) ? either : [US_ASSETS];
  if (v === null) return either;
  if (v.kind === "literal" && typeof v.value === "string") return basesForHost(v.value) ?? either;
  if (v.kind === "env") {
    const given = env[v.name];
    return given === undefined || given.trim() === "" ? either : (basesForHost(given) ?? either);
  }
  return either;
}

/** The SDK reads no project settings when the init turns their loading off (posthog-core.js _shouldDisableFlags). */
function loadingOff(init: ResolvedInit): string | null {
  for (const name of ["advanced_disable_flags", "advanced_disable_decide"]) {
    const v = property(init.site.config, name);
    if (v === undefined || v === null) continue;
    if (v.kind === "literal" && v.value === false) continue;
    return `this setup sets ${name}, so the SDK may not load the project settings`;
  }
  return null;
}

function ownKey(init: ResolvedInit, env: Readonly<Record<string, string | undefined>>, readText: ReadText): { key: { value: string; from: "code" | "env" } | null; reason: string } {
  const k = init.site.key;
  if (k === null) return { key: null, reason: "no project key found for this setup" };
  if (k.kind === "literal" || k.kind === "env") {
    const problem = keyChainProblem(init, readText);
    if (problem !== null) return { key: null, reason: problem };
  }
  if (k.kind === "literal" && typeof k.value === "string") {
    return KEY_RE.test(k.value) ? { key: { value: k.value, from: "code" }, reason: "" } : { key: null, reason: "the key written is not a PostHog project key (phc_...)" };
  }
  if (k.kind === "env") {
    const given = env[k.name];
    if (given === undefined || given.trim() === "") return { key: null, reason: `the key comes from ${k.source}.${k.name}, which is not set where the scan runs` };
    return KEY_RE.test(given.trim()) ? { key: { value: given.trim(), from: "env" }, reason: "" } : { key: null, reason: `${k.source}.${k.name} does not hold a PostHog project key (phc_...)` };
  }
  return { key: null, reason: "the key is built by an expression, so the scan cannot tell which project it is" };
}

/**
 * Every `phc_` text the scan reaches for a setup's key, through any form (a `let`, an import, an
 * object property, a fallback), whether or not that form is read for certain.
 */
export function keyTexts(key: ResolvedValue | null): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(/phc_[A-Za-z0-9_-]+/g)) out.add(m[0]);
      return;
    }
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    for (const [k, x] of Object.entries(v)) if (k !== "origin") walk(x);
  };
  walk(key);
  return [...out].sort();
}

/**
 * True when --resolve-remote could settle this setup: it loads the project settings, and its key is
 * written in code, comes from a variable the code names, or is the one --posthog-token key for the only
 * setup. Local data only: nothing is read from the environment.
 */
export function couldSettle(init: ResolvedInit, setups: number, cliKeys: readonly string[], readText: ReadText): boolean {
  if (loadingOff(init) !== null) return false;
  const k = init.site.key;
  const literal = k !== null && k.kind === "literal" && typeof k.value === "string" && KEY_RE.test(k.value);
  if ((literal || (k !== null && k.kind === "env")) && keyChainProblem(init, readText) === null) return true;
  return cliKeys.length === 1 && setups === 1 && keyTexts(k).every((t) => cliKeys.includes(t));
}

export function planRemote(inits: readonly ResolvedInit[], cliKeys: readonly string[], env: Readonly<Record<string, string | undefined>>, readText: ReadText): RemotePlan[] {
  const setups = remoteSetups(inits);
  const plans = setups.map((init): RemotePlan => {
    const base = { siteId: init.site.id, setup: `${init.site.location.file}:${init.site.location.startLine}`, bases: basesOf(init, env) };
    const off = loadingOff(init);
    if (off !== null) return { ...base, key: null, reason: off };
    const own = ownKey(init, env, readText);
    // A --posthog-token key is tied to a setup when it is the only key for the only setup and the code
    // holds no other project key for it (any `phc_` text the scan reaches for the setup's key, read for
    // certain or not), or when it is the setup's own key.
    const writesOther = keyTexts(init.site.key).some((t) => !cliKeys.includes(t));
    if (cliKeys.length === 1 && setups.length === 1 && !writesOther) return { ...base, key: { value: cliKeys[0] as string, from: "cli" }, reason: null };
    if (own.key !== null && cliKeys.includes(own.key.value)) return { ...base, key: { value: own.key.value, from: "cli" }, reason: null };
    if (own.key !== null) return { ...base, key: own.key, reason: null };
    if (cliKeys.length > 0 && writesOther) return { ...base, key: null, reason: `the code holds another project key (phc_...) for this setup that the scan cannot read for certain, so the --posthog-token key is not used (${own.reason})` };
    if (cliKeys.length > 0) return { ...base, key: null, reason: `${cliKeys.length} --posthog-token key${cliKeys.length === 1 ? "" : "s"} for ${setups.length} setups: no key can be tied to this one (${own.reason})` };
    return { ...base, key: null, reason: own.reason };
  });
  return plans.sort((a, b) => (a.siteId < b.siteId ? -1 : a.siteId > b.siteId ? 1 : 0));
}

/** The keys that are not written in the code (the command line's, the environment's): every output hides them. */
export function planKeys(plans: readonly RemotePlan[]): string[] {
  return [...new Set(plans.flatMap((p) => (p.key === null || p.key.from === "code" ? [] : [p.key.value])))];
}

export const RECORDING_OFF = "recording off in the project";
export const RECORDING_ON = "recording on in the project";

/** What each setup's request gave, for every output (ScanReport.remote), sorted by setup. */
export function remoteReport(plans: readonly RemotePlan[], settings: RemoteSettings): RemoteSetupReport[] {
  const out = plans.map((p): RemoteSetupReport => {
    const r = settings.sites[p.siteId];
    if (r === undefined || !r.fetched) return { vendor: "posthog", setup: p.setup, fetched: false, fetchedAt: null, url: null, keyFrom: p.key?.from ?? null, result: r?.reason ?? p.reason ?? "not fetched" };
    return { vendor: "posthog", setup: p.setup, fetched: true, fetchedAt: r.fetchedAt, url: r.url, keyFrom: r.keyFrom, result: r.sessionRecording === false ? RECORDING_OFF : RECORDING_ON };
  });
  const line = (s: string): [string, number] => {
    const i = s.lastIndexOf(":");
    return [s.slice(0, i), Number(s.slice(i + 1))];
  };
  return out.sort((a, b) => {
    const [fa, la] = line(a.setup);
    const [fb, lb] = line(b.setup);
    return fa < fb ? -1 : fa > fb ? 1 : la - lb;
  });
}
