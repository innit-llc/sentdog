// The only module that uses the network, and only when `--resolve-remote` (or `"resolveRemote": true`
// in the configuration file) turns it on: the CLI calls resolveRemoteSettings then, and never
// otherwise.
//
// What it sends: one GET per (host, key) to the URL posthog-js itself loads its settings from
// (<assets host>/array/<public project key>/config), nothing else: no code, no file name, no header
// beyond `accept`. Each request has a 5 s timeout and is tried once more on a timeout, a network
// error or a server error. A setup whose settings cannot be fetched keeps "depends on dashboard",
// with the reason.

import type { RemoteSettings, RemoteSiteResult } from "../types.ts";
import { maskedUrl, settingsUrl, type RemotePlan } from "./plan.ts";

export interface RemoteResponse {
  status: number;
  text(): Promise<string>;
}

/** One GET. Tests pass their own; the CLI uses the platform's. */
export type RemoteGet = (url: string, signal: AbortSignal) => Promise<RemoteResponse>;

export const platformGet: RemoteGet = (url, signal) => globalThis.fetch(url, { method: "GET", signal, headers: { accept: "application/json" } });

export interface RemoteOptions {
  get?: RemoteGet;
  /** The time a response is recorded at. */
  now?: () => Date;
  timeoutMs?: number;
}

type Outcome = { ok: true; sessionRecording: false | Readonly<Record<string, unknown>>; at: string } | { ok: false; reason: string; retry: boolean };

class TimedOut extends Error {}

async function once(get: RemoteGet, url: string, timeoutMs: number, now: () => Date): Promise<Outcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimedOut());
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([get(url, controller.signal), timeout]);
    if (res.status < 200 || res.status > 299) return { ok: false, reason: `the server answered HTTP ${res.status}`, retry: res.status >= 500 };
    const text = await Promise.race([res.text(), timeout]);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, reason: "the answer is not JSON", retry: false };
    }
    if (body === null || typeof body !== "object" || Array.isArray(body) || !("sessionRecording" in body)) return { ok: false, reason: "the answer holds no replay settings", retry: false };
    const sr = (body as { sessionRecording: unknown }).sessionRecording;
    if (sr !== false && (sr === null || typeof sr !== "object" || Array.isArray(sr))) return { ok: false, reason: "the answer's replay settings are neither off nor a settings object", retry: false };
    return { ok: true, sessionRecording: sr as false | Readonly<Record<string, unknown>>, at: now().toISOString().replace(/\.\d{3}Z$/, "Z") };
  } catch (err) {
    if (err instanceof TimedOut) return { ok: false, reason: `no answer within ${Math.round(timeoutMs / 100) / 10} s`, retry: true };
    // The error's own text may hold the URL (and so the key): only its code is shown.
    const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
    return { ok: false, reason: `could not connect${typeof code === "string" && /^[A-Z_]+$/.test(code) ? ` (${code})` : ""}`, retry: true };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Fetches the settings for every plan with a key: one request per (host, key), shared by the setups that use it. */
export async function resolveRemoteSettings(plans: readonly RemotePlan[], options: RemoteOptions = {}): Promise<RemoteSettings> {
  const get = options.get ?? platformGet;
  const now = options.now ?? ((): Date => new Date());
  const timeoutMs = options.timeoutMs ?? 5000;
  const asked = new Map<string, Promise<Outcome>>();
  const ask = (url: string): Promise<Outcome> => {
    let p = asked.get(url);
    if (p === undefined) {
      p = once(get, url, timeoutMs, now).then((first) => (first.ok || !first.retry ? first : once(get, url, timeoutMs, now)));
      asked.set(url, p);
    }
    return p;
  };
  const sites: Record<string, RemoteSiteResult> = {};
  // In order, so the requests and their times follow the plans' order.
  for (const plan of plans) {
    if (plan.key === null) {
      sites[plan.siteId] = { fetched: false, reason: plan.reason ?? "no project key found for this setup", tried: [] };
      continue;
    }
    const tried: string[] = [];
    const reasons: string[] = [];
    let done: RemoteSiteResult | null = null;
    for (const base of plan.bases) {
      const shown = maskedUrl(base, plan.key.value);
      tried.push(shown);
      const out = await ask(settingsUrl(base, plan.key.value));
      if (out.ok) {
        done = { fetched: true, fetchedAt: out.at, url: shown, keyFrom: plan.key.from, sessionRecording: out.sessionRecording };
        break;
      }
      reasons.push(`${shown}: ${out.reason}`);
    }
    sites[plan.siteId] = done ?? { fetched: false, reason: `the settings could not be fetched (${reasons.join("; ")})`, tried };
  }
  return { sites };
}
