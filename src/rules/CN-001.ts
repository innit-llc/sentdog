// CN-001: Tracking starts at page load although consent is declared required (concern consent.startup).
// Runs only when the configuration declares `consentRequired: true` (whether consent is required is a
// fact about the product, asked of the user, never read from code).
//
// An init is reported when it runs at page load and nothing in its own setting waits for consent:
// - it is a site that starts the SDK: not a later call tied to no init, not an
//   integration or later-call shape that is a site of its own, not a snippet inside a string;
// - it runs at load: no enclosing condition, function or callback (an init inside one is not reported,
//   with the exceptions below), no markup context around its script block (ScriptBlock.enclosing: a server template, a
//   template block, a component instance, an event handler, a script type the browser does not run at
//   load), a block that is a plain script (not an event attribute, a template expression or
//   server-side frontmatter), and a script element it comes from runs at load (scriptRunsAtLoad);
//   an element a component renders whose one condition is that component counts as at load when the
//   framework renders the component on load (InitSite.renderedOnLoad: the written export of a page,
//   layout or other framework entry, or a component such a one renders with no condition); so does an
//   init at the top of the inline code of a script element written in JSX whose one condition is that
//   component (EnclosingContext.renderedUnder), the element's rule;
// - its consent.startup setting is not protected. Exposed (a value written in code, or the default of
//   the version in use): the setting's certainty. Unknown, or no option of the SDK for this concern in
//   the knowledge base: "unresolved", because then nothing shows that the SDK holds back until consent.
//   An SDK with no such option (error monitoring) is reported only while the init can record a
//   session replay (its replay.enabled setting is not protected): an
//   error-monitoring-only init is not tracking that starts at page load.
//   Protected by an option that a verified knowledge-base off switch lists as lifted by a later call:
//   reported at that call when it is one of the init's later calls (InitSite.laterCalls holds only
//   calls that run on load, unconditionally, after the init, from a file loaded with the init's
//   file), with the setting's certainty. Lifted by another option written in code (the knowledge
//   base names options that let events or stored consent through): reported at that option, at
//   "unresolved", because whether anything is sent before consent then depends on the option's value
//   and on consent stored outside the scanned code. A lifting call that runs only in a handler or
//   under a condition is a site of its own and lifts nothing here (the intended consent flow).
// The rule never reads `startsAtLoad` and never applies a gate: an SDK that appears off is capped by
// buildFindings at "unresolved" with the gate's evidence ("may start").
// Callbacks that run at load: an init whose only enclosing functions are a page-load listener
// (`window.addEventListener("load" | "DOMContentLoaded", ...)`, or a function passed to one by name at
// the top level of its file), or a function and the effect it registers (`useEffect`,
// `useLayoutEffect`: it runs when the component is first shown), is reported as above but at most
// "unresolved", saying which callback it runs in. So is an init in a function called where it is
// written (`(function (w, d) { ... })(window, document)`, `(() => { ... })()`, `.call(this)`:
// invokedInPlace), the form vendor tags are pasted in, which runs when the code around it runs: such
// a function is set aside and what encloses it is read as above (none: it runs at page load). It
// stays a function for later calls (a function called at load raises no certainty). Any other callback (a consent callback, an event
// handler) or any condition keeps the init unreported. No name is classified: the listener's event
// is read from the call, and the effect hooks are React's own exports.

import { weakest } from "../effective/certainty.ts";
import { isRisky, readPath } from "../effective/value.ts";
import { blockHolding, scriptRunsAtLoad } from "../extract/extract.ts";
import { invokedInPlace, isFunctionNode, locOf, staticString, walk } from "../facts/ast.ts";
import { vendorOf } from "../kb/lookup.ts";
import type { Node as BabelNode } from "@babel/types";
import type { Certainty, ConditionFact, EffectiveSetting, ElementFact, Finding, KbSdkGate, KnowledgeBase, LaterCall, ProvenanceEntry, ResolvedInit, ResolvedValue, Rule, RuleHit, RuleInput, ScriptBlock, SourceLocation } from "../types.ts";
import { startConditions } from "../facts/conditions.ts";
import { at, declaredFact, ruleLocation, sameStart, settingMessage, settingOf, startsSdk } from "./core.ts";

/**
 * The script block of `input.facts` that holds a location (original-file coordinates), or null: the
 * innermost one, since a script element's inline code written in JSX is a block inside its file's.
 */
function blockAt(input: Pick<RuleInput, "facts">, l: SourceLocation): ScriptBlock | null {
  return blockHolding((input.facts.find((f) => f.file === l.file)?.asts ?? []).map((x) => x.block), l);
}

function contains(outer: SourceLocation, l: SourceLocation): boolean {
  if (outer.file !== l.file) return false;
  const afterStart = l.startLine > outer.startLine || (l.startLine === outer.startLine && l.startColumn >= outer.startColumn);
  const beforeEnd = l.startLine < outer.endLine || (l.startLine === outer.endLine && l.startColumn < outer.endColumn);
  return afterStart && beforeEnd;
}

/** A `<script src>` element that holds the location (an init delivered by a script tag), or null. */
function scriptElementAt(input: Pick<RuleInput, "facts">, l: SourceLocation): ElementFact | null {
  const file = input.facts.find((f) => f.file === l.file);
  return file?.elements.find((e) => e.tag.toLowerCase() === "script" && (e.scriptSrc !== null || e.srcExpression === true) && contains(e.location, l)) ?? null;
}

const PLAIN_BLOCKS: ReadonlySet<ScriptBlock["origin"]> = new Set(["whole-file", "script-tag"]);

/**
 * What keeps an init from running at page load, in words, or null when nothing does: its own
 * conditions, the markup around its block, a block that is not a plain script, or a script element
 * the browser does not run at load.
 */
export function notOnLoad(input: Pick<RuleInput, "facts">, init: ResolvedInit): string | null {
  const first = startConditions(init.site)[0];
  if (first !== undefined) return `${first.kind} ${first.text}`;
  return markupNotOnLoad(input, init);
}

/** What keeps an init from running at page load other than its own conditions: the markup around it, or its script element. */
function markupNotOnLoad(input: Pick<RuleInput, "facts">, init: ResolvedInit): string | null {
  const block = blockAt(input, init.site.location);
  if (block !== null) {
    // A JSX script element's inline code whose element the framework renders on load runs at load as the element does.
    const around = block.enclosing?.find((e) => e.renderedUnder === undefined || init.site.renderedOnLoad === undefined);
    if (around !== undefined) return `${around.kind} ${around.text}`;
    if (!PLAIN_BLOCKS.has(block.origin)) return block.origin;
  }
  const el = scriptElementAt(input, init.site.location);
  if (el !== null) {
    const type = el.attributes.find((a) => a.name.toLowerCase() === "type")?.value ?? null;
    const nomodule = el.attributes.some((a) => a.name.toLowerCase() === "nomodule");
    if (!scriptRunsAtLoad(type, nomodule)) return `script type ${type ?? "nomodule"}`;
  }
  return null;
}

const LOAD_EVENTS: ReadonlySet<string> = new Set(["load", "DOMContentLoaded"]);
const PAGE_OBJECTS: ReadonlySet<string> = new Set(["window", "document", "self", "globalThis"]);
const EFFECT_HOOK = /^(?:React\.)?(?:useEffect|useLayoutEffect)$/;

/** The page-load event a call listens for: `<window|document|self|globalThis>.addEventListener("load" | "DOMContentLoaded", ...)` or a bare `addEventListener(...)`; else null. */
function loadEvent(call: BabelNode): string | null {
  if (call.type !== "CallExpression" && call.type !== "OptionalCallExpression") return null;
  const callee = call.callee as BabelNode;
  const onPage =
    (callee.type === "Identifier" && callee.name === "addEventListener") ||
    ((callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
      !callee.computed &&
      callee.property.type === "Identifier" &&
      callee.property.name === "addEventListener" &&
      callee.object.type === "Identifier" &&
      PAGE_OBJECTS.has(callee.object.name));
  const first = call.arguments[0];
  const event = onPage && first !== undefined ? staticString(first as BabelNode) : null;
  return event !== null && LOAD_EVENTS.has(event) ? event : null;
}

/** Calls in a file's parsed blocks, with whether a function encloses them. */
function callsIn(input: Pick<RuleInput, "facts">, file: string, visit: (call: BabelNode, inFunction: boolean) => void): void {
  for (const { ast } of input.facts.find((f) => f.file === file)?.asts ?? []) {
    walk(ast as unknown as BabelNode, (node, ancestors) => {
      if (node.type === "CallExpression" || node.type === "OptionalCallExpression") visit(node, ancestors.some((a) => isFunctionNode(a)));
    });
  }
}

/** Whether a condition is a function called where it is written (invokedInPlace), found by its location in its file's parsed blocks. */
function calledInPlace(input: Pick<RuleInput, "facts">, c: ConditionFact): boolean {
  if (c.kind !== "function") return false;
  let found = false;
  for (const { ast } of input.facts.find((f) => f.file === c.location.file)?.asts ?? []) {
    walk(ast as unknown as BabelNode, (node, ancestors) => {
      if (found) return false;
      if (isFunctionNode(node) && sameStart(locOf(c.location.file, node), c.location)) found = invokedInPlace(ancestors, node);
      return undefined;
    });
    if (found) break;
  }
  return found;
}

/**
 * The callback an init runs in when that callback runs at page load or when a component is first
 * shown, in words, or null (see the header): a page-load listener's callback, a function passed to
 * one by name at the top level of its file, or a function and its effect callback.
 */
export function loadCallback(input: Pick<RuleInput, "facts">, init: ResolvedInit): string | null {
  // A function called where it is written runs when the code around it runs: set aside.
  const inPlace = init.site.conditions.filter((x) => calledInPlace(input, x));
  const c = init.site.conditions.filter((x) => !inPlace.includes(x));
  const [first, second] = c;
  if (c.length === 0 && inPlace.length > 0) {
    const fn = inPlace[inPlace.length - 1] as ConditionFact;
    return `a function called where it is written (${at(fn.location)}), which runs when the page loads`;
  }
  if (c.length === 1 && first?.kind === "callback") {
    let event: string | null = null;
    callsIn(input, first.location.file, (call) => {
      if (event === null && (call.type === "CallExpression" || call.type === "OptionalCallExpression") && sameStart(locOf(first.location.file, call.callee as BabelNode), first.location)) event = loadEvent(call);
    });
    return event === null ? null : `a ${event} listener (${first.text} at ${at(first.location)}), which runs when the page loads`;
  }
  if (c.length === 1 && first?.kind === "function") {
    let found: { event: string; location: SourceLocation } | null = null;
    callsIn(input, first.location.file, (call, inFunction) => {
      if (found !== null || inFunction || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression")) return;
      const listener = call.arguments[1];
      const event = loadEvent(call);
      if (event !== null && listener?.type === "Identifier" && listener.name === first.text) found = { event, location: locOf(first.location.file, call) };
    });
    const f = found as { event: string; location: SourceLocation } | null;
    return f === null ? null : `function ${first.text}, which ${at(f.location)} adds as a ${f.event} listener: it runs when the page loads`;
  }
  if (c.length === 2 && first?.kind === "function" && second?.kind === "callback" && EFFECT_HOOK.test(second.text)) {
    return `the ${second.text} callback of ${first.text} (${at(second.location)}), which runs when ${first.text} is first shown`;
  }
  return null;
}

/** How an element a component the framework renders on load renders (InitSite.renderedOnLoad) starts, in words. */
function renderedText(init: ResolvedInit): string {
  const r = init.site.renderedOnLoad;
  const via = (r?.via ?? []).map((l) => at(l));
  const chain = via.length === 0 ? "" : `, rendered in turn at ${via.join(", then ")}`;
  const inline = r?.inlineOf;
  if (inline !== undefined) return `The init at ${at(init.site.location)} is in the inline code of the script element at ${at(inline.element)}, rendered, outside any condition, by ${inline.component}${chain}, which the framework renders whenever ${r?.entry ?? "its entry"} loads: it starts at page load`;
  return `The init at ${at(init.site.location)} is an element rendered, outside any condition, by ${init.site.conditions[0]?.text ?? "a component"}${chain}, which the framework renders whenever ${r?.entry ?? "its entry"} loads: it starts at page load`;
}

function message(base: Finding["message"], extraFacts: readonly string[], extraInferences: readonly { text: string; certainty: Certainty }[]): Finding["message"] {
  return { facts: [...extraFacts, ...base.facts], inferences: [...base.inferences, ...extraInferences] };
}

export const CN_001: Rule = {
  id: "CN-001",
  title: "Tracking starts at page load although consent is declared required",
  checkTitle: "Tracking may start at page load although consent is declared required",
  concern: "consent.startup",
  severity: "warning",
  experimental: false,
  looksAt: "Inits that run at page load outside any condition, function or callback (and, as a finding to check, inits in a page-load listener or a component's effect), and whether the SDK's own settings make it wait for consent; only when the configuration declares that consent is required.",
  why: "When consent is required, the SDK should send nothing and store nothing before the visitor agrees; an init that runs at load with no waiting setting starts sending events, and with them identifiers, as soon as the page opens.",
  remediation: "Start the SDK only after consent (call the init from the consent callback), or turn on the SDK's setting that holds tracking until opt-in and call its opt-in method from the consent handler only.",
  sends: "Starts tracking at page load, before the visitor consents, and sends to {vendor}",
  evaluate(input) {
    const declared = input.config.declared.consentRequired;
    if (declared === null || declared.value !== true) return [];
    const why = declaredFact(input, "consentRequired", true, declared.line);
    const out: RuleHit[] = [];
    for (const init of input.inits) {
      if (!startsSdk(init, input.kb)) continue;
      // An init in a callback that runs at load is reported at most "unresolved"; any other is not.
      let callback: string | null = null;
      if (notOnLoad(input, init) !== null) {
        callback = markupNotOnLoad(input, init) === null ? loadCallback(input, init) : null;
        if (callback === null) continue;
      }
      const setting = settingOf(init, CN_001.concern);
      if (setting === null) continue;
      const base = { ruleId: CN_001.id, initId: init.site.id, vendor: init.site.vendor, concern: CN_001.concern, severity: CN_001.severity, effective: setting };
      const onLoad = callback !== null ? `The init at ${at(init.site.location)} runs in ${callback}` : init.site.renderedOnLoad !== undefined ? renderedText(init) : `The init at ${at(init.site.location)} runs at page load, outside any condition, function or callback`;
      const inCallback: { text: string; certainty: Certainty }[] =
        callback === null ? [] : [{ text: "The init runs in a callback: when it is called, and whether consent is asked first, is not proven from code", certainty: "unresolved" }];
      const cap = (c: Certainty): Certainty => (callback === null ? c : weakest(c, "unresolved"));
      if (setting.state === "exposed" || setting.state === "dashboard-dependent") {
        const certainty = setting.state === "exposed" ? setting.certainty : weakest(setting.certainty, "dashboard");
        out.push({ ...base, certainty: cap(certainty), location: ruleLocation(init, setting), message: message(settingMessage(setting), [why, onLoad], inCallback) });
        continue;
      }
      if (setting.state === "unknown") {
        // An SDK with no consent setting in the knowledge base (error monitoring) is in scope only
        // while the init can record a session replay (2026-11-26): a replay records the visitor's
        // session from page load; error reports do not. Its replay.enabled setting must not be
        // protected; one the vendor does not have at all keeps the init out.
        let replayFact: string | null = null;
        if (setting.options.length === 0) {
          const replay = settingOf(init, "replay.enabled");
          if (replay === null || replay.state === "protected") continue;
          replayFact = `The init can record a session replay (${replay.state === "exposed" ? "recording is on" : replay.state === "dashboard-dependent" ? "recording depends on the dashboard" : "whether it records could not be told"})`;
        }
        const gap =
          setting.options.length === 0
            ? "The knowledge base records no setting of this SDK that holds tracking until consent; a hook or wrapper the scan does not read may still hold events back"
            : "Whether the init waits for consent could not be told from code";
        out.push({ ...base, certainty: "unresolved", location: init.site.location, message: message(settingMessage(setting), [why, onLoad, ...(replayFact === null ? [] : [replayFact])], [{ text: gap, certainty: "unresolved" }, ...inCallback]) });
        continue;
      }
      // Protected: an opt-out written in code. It still starts at load when the init's own on-load
      // calls lift it (an off switch of the knowledge base names the lifting call).
      const lift = liftingCall(input.kb, init, setting);
      if (lift !== null) {
        const text = `${lift.call.method} is called at ${at(lift.call.location)} on page load, with no condition, after the init; it lifts ${lift.option}`;
        out.push({ ...base, certainty: cap(setting.certainty), location: lift.call.location, message: message(settingMessage(setting), [why, onLoad, text], inCallback) });
        continue;
      }
      const byOption = liftingOption(input.kb, init, setting);
      if (byOption === null) continue;
      const text = `${byOption.lifter} is written at ${at(byOption.location)}; the knowledge base lists it among what lifts ${byOption.option}`;
      const gap = `Whether events are sent before consent then depends on the value of ${byOption.lifter} and on consent stored outside the scanned code`;
      out.push({ ...base, certainty: "unresolved", location: byOption.location, message: message(settingMessage(setting), [why, onLoad, text], [{ text: gap, certainty: "unresolved" }, ...inCallback]) });
    }
    return out;
  },
};

/** The verified SDK-wide off switches of this init's shape set by an option of `setting` written in code. */
function offSwitches(kb: KnowledgeBase, init: ResolvedInit, setting: EffectiveSetting): { option: string; gate: KbSdkGate }[] {
  const written = new Set(codeValues(setting).map((p) => p.optionId));
  const out: { option: string; gate: KbSdkGate }[] = [];
  for (const gate of vendorOf(kb, init.site.vendor)?.sdkGates ?? []) {
    if (gate.scope !== "sdk" || gate.status === "unverified" || !("option" in gate.target)) continue;
    const option = gate.target.option;
    if (setting.options.includes(option) && written.has(option) && gate.target.shapeIds.includes(init.site.shapeId)) out.push({ option, gate });
  }
  return out;
}

/** Code values of a setting (not the absence of a call), sorted by location. */
function codeValues(setting: EffectiveSetting): Extract<ProvenanceEntry, { kind: "code" }>[] {
  return setting.provenance
    .filter((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true)
    .sort((a, b) => a.location.startLine - b.location.startLine || a.location.startColumn - b.location.startColumn);
}

/** A later call of the init that lifts a verified off switch written in code. */
function liftingCall(kb: KnowledgeBase, init: ResolvedInit, setting: EffectiveSetting): { option: string; call: LaterCall } | null {
  for (const { option, gate } of offSwitches(kb, init, setting)) {
    for (const l of gate.liftedBy ?? []) {
      if (!("laterCall" in l)) continue;
      const call = [...init.site.laterCalls]
        .filter((c) => c.method === l.laterCall && c.binding !== "own-site" && c.conditions.length === 0)
        .sort((a, b) => a.location.startLine - b.location.startLine || a.location.startColumn - b.location.startColumn)[0];
      if (call !== undefined) return { option, call };
    }
  }
  return null;
}

/** Another option written in code for this init that a verified off switch lists as lifting it. */
function liftingOption(kb: KnowledgeBase, init: ResolvedInit, setting: EffectiveSetting): { option: string; lifter: string; location: SourceLocation } | null {
  const vendor = vendorOf(kb, init.site.vendor);
  for (const { option, gate } of offSwitches(kb, init, setting)) {
    for (const l of gate.liftedBy ?? []) {
      if (!("option" in l)) continue;
      // Read where the knowledge base locates the option: in this init's config, or in an argument
      // of one of its on-load later calls. A value that may satisfy the lift (or cannot be told) counts.
      const reads: ResolvedValue[] = [];
      for (const loc of vendor?.options.find((o) => o.id === l.option)?.locate ?? []) {
        if (loc.in === "init-config" && loc.shapeId === init.site.shapeId) reads.push(...readPath(init.site.config, loc.property).leaves);
        if (loc.in === "later-call" && loc.argIndex !== null) {
          for (const c of init.site.laterCalls) if (c.method === loc.method && c.binding !== "own-site") reads.push(...readPath(c.args[loc.argIndex] ?? null, loc.property).leaves);
        }
      }
      const lifts = reads
        .filter((v) => isRisky([l.predicate], v) !== false)
        .sort((a, b) => a.origin.at.startLine - b.origin.at.startLine || a.origin.at.startColumn - b.origin.at.startColumn)[0];
      if (lifts !== undefined) return { option, lifter: l.option, location: lifts.origin.at };
    }
  }
  return null;
}
