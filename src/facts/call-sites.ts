// Calls on a vendor's SDK for the rules that read call sites (identify, capture, event payload;
// RuleInput.callSites).
//
// A call is found when its callee resolves (the cross-file resolver: imports, re-exports, globals)
// to one of the vendor's packages or global roots and its last segment is one of the asked names.
// It is tied to an init by the same rules as a later call: the vendor's only init in the call's own
// file, else its only init whose file one entry loads together with the call's file
// (EvidenceReach.countsFor). Anything else is tied to no init (`initId: null`), and a rule then
// reports the call at most "unresolved". Nothing here looks for later calls of an init.

import type { Node as BabelNode } from "@babel/types";
import { invokedInPlace, isFunctionNode, keyName, locOf, unwrap, walk } from "./ast.ts";
import { StaticResolver } from "../resolve/resolve.ts";
import { onLoadConditions, packageName } from "./init.ts";
import { vendorOf } from "../kb/lookup.ts";
import { commandGlobals, mayBeExportedCommand, readCommand } from "./command.ts";
import type { TieReading, TieSides } from "../reach/reach.ts";
import type { CallSite, CalleeRef, FileFacts, KnowledgeBase, ObjectPass, RelPath, ResolvedInit, ResolvedProperty, ResolvedValue, Resolver, SourceLocation, VendorId } from "../types.ts";

export interface CallSiteOptions {
  facts: readonly FileFacts[];
  inits: readonly ResolvedInit[];
  kb: KnowledgeBase;
  resolver: Resolver;
  /** Whether one entry loads both files unconditionally (EvidenceReach.countsFor). */
  sharesEntry: (initFile: RelPath, file: RelPath) => boolean;
  /** Same-side tying (reach.ts TieSides); without it a call ties by `sharesEntry` alone. */
  sides?: TieSides;
}

// A constructor call is a call site too: a data call can be a class the SDK exports (`new Client(key, user)`).
const CALLS = new Set(["CallExpression", "OptionalCallExpression", "NewExpression"]);

/** The name a JSX element is written with (`Provider`, `Flags.Provider`: its last segment), or null. */
function jsxLastName(name: BabelNode): string | null {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") return name.property.name;
  return null;
}

/**
 * A JSX element's props as one object: React calls the component with them, so
 * `<Provider context={user} {...rest}>` is read as `Provider({ context: user, ...rest })`. A spread
 * whose value is an object is applied in place; any other spread may set any prop (`opaque`), and the
 * props written after the last such spread are its overrides. `children` is never a prop read here.
 */
function jsxProps(resolver: Resolver, file: RelPath, el: Extract<BabelNode, { type: "JSXElement" }>): ResolvedValue {
  const props = new Map<string, ResolvedProperty>();
  const opaque: ResolvedValue[] = [];
  let overrides: string[] = [];
  for (const a of el.openingElement.attributes) {
    if (a.type === "JSXSpreadAttribute") {
      const v = resolver.resolve({ file, node: a.argument as BabelNode });
      if (v.kind === "object") {
        for (const p of v.properties) {
          props.delete(p.key);
          props.set(p.key, p);
        }
        if (v.opaque.length > 0) {
          opaque.push(...v.opaque);
          overrides = [...(v.overrides ?? [])];
        } else if (opaque.length > 0) overrides.push(...v.properties.map((p) => p.key));
      } else {
        opaque.push(v);
        overrides = [];
      }
      continue;
    }
    if (a.name.type !== "JSXIdentifier") continue;
    const key = a.name.name;
    const raw = a.value as BabelNode | null;
    const keyAt = locOf(file, a.name as BabelNode);
    let value: ResolvedValue;
    if (raw === null) value = { kind: "literal", value: true, origin: { at: locOf(file, a as BabelNode), via: [] } };
    else if (raw.type === "JSXExpressionContainer") {
      const e = raw.expression as BabelNode;
      value = e.type === "JSXEmptyExpression" ? { kind: "undefined", origin: { at: locOf(file, raw), via: [] } } : resolver.resolve({ file, node: e });
    } else value = resolver.resolve({ file, node: raw });
    props.delete(key);
    props.set(key, { key, value, keyAt });
    if (opaque.length > 0) overrides.push(key);
  }
  const unique = [...new Set(overrides)].filter((k) => props.has(k));
  return { kind: "object", properties: [...props.values()], opaque, ...(unique.length > 0 ? { overrides: unique } : {}), origin: { at: locOf(file, el.openingElement as BabelNode), via: [] } };
}

/** The vendor's packages (import sources) and global roots, from its init shapes and packages. */
function vendorRoots(kb: KnowledgeBase, vendor: VendorId): { modules: string[]; globals: Set<string> } {
  const v = vendorOf(kb, vendor);
  const modules = new Set<string>();
  const globals = new Set<string>();
  for (const p of v?.packages ?? []) if (!p.name.startsWith("cdn:")) modules.add(p.name);
  for (const s of v?.initShapes ?? []) {
    for (const m of s.importFrom) modules.add(m);
    const match = s.match;
    if (match !== undefined && (match.kind === "call" || match.kind === "new")) for (const g of match.globalPaths) if (g[0] !== undefined) globals.add(g[0]);
  }
  // A command's global (KbVendor.commands: a command function, a queue the snippet defines) is the vendor's too.
  for (const c of v?.commands ?? []) {
    if (c.global?.[0] !== undefined) globals.add(c.global[0]);
    if (c.queue?.path[0] !== undefined) globals.add(c.queue.path[0]);
  }
  // A data call made on a global the snippet defines (KbDataCall.global: `Brevo.identify(...)`) names a root of the
  // vendor's too, with or without a command row for it.
  for (const d of v?.dataCalls ?? []) if (d.global?.[0] !== undefined) globals.add(d.global[0]);
  return { modules: [...modules].sort(), globals };
}

const ALL_ROOTS = new WeakMap<KnowledgeBase, { modules: string[]; globals: Set<string> }>();

function everyVendorRoots(kb: KnowledgeBase): { modules: string[]; globals: Set<string> } {
  const hit = ALL_ROOTS.get(kb);
  if (hit !== undefined) return hit;
  const modules = new Set<string>();
  const globals = new Set<string>();
  for (const v of kb.vendors) {
    const r = vendorRoots(kb, v.vendor);
    for (const m of r.modules) modules.add(m);
    for (const g of r.globals) globals.add(g);
  }
  const out = { modules: [...modules].sort(), globals };
  ALL_ROOTS.set(kb, out);
  return out;
}

function ofVendor(callee: CalleeRef, roots: { modules: readonly string[]; globals: ReadonlySet<string> }): boolean {
  if (callee.module === null) return callee.path.length >= 2 && roots.globals.has(callee.path[0] as string);
  const module = callee.module;
  return roots.modules.some((m) => module === m || module.startsWith(`${m}/`));
}

/** The name a call is made through, before resolving it (a cheap filter). */
function lastName(callee: { type: string; name?: string; property?: { type: string; name?: string; value?: unknown }; computed?: boolean }): string | null {
  if (callee.type === "Identifier") return callee.name ?? null;
  if ((callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") && callee.property !== undefined) {
    if (callee.property.type === "Identifier" && callee.computed !== true) return callee.property.name ?? null;
    if (callee.property.type === "StringLiteral" && typeof callee.property.value === "string") return callee.property.value;
  }
  return null;
}

/**
 * `sentrySetUser(...)` with `import { setUser as sentrySetUser } from "<package>"`: the asked name a
 * renamed import binds (run 1 defect), else null. Only an identifier bound to an import is looked up.
 */
function importedName(resolver: Resolver, file: RelPath, callee: BabelNode, wanted: ReadonlySet<string>): string | null {
  if (!(resolver instanceof StaticResolver)) return null;
  const n = callee.type === "JSXIdentifier" ? callee : unwrap(callee);
  if (n.type !== "Identifier" && n.type !== "JSXIdentifier") return null;
  const b = resolver.bindingOf(file, n);
  return b !== null && b.kind === "import" && wanted.has(b.imported) ? b.imported : null;
}

/** A type-only import of `local` in the file (`import type { X }`, `import { type X }`), which binds no value. */
function typeImport(resolver: StaticResolver, file: RelPath, local: string): { source: string; imported: string } | null {
  for (const { ast } of resolver.index(file)?.facts.asts ?? []) {
    for (const stmt of ast.program.body) {
      if (stmt.type !== "ImportDeclaration") continue;
      for (const sp of stmt.specifiers) {
        if (sp.local.name !== local) continue;
        const imported = sp.type === "ImportDefaultSpecifier" ? "default" : sp.type === "ImportNamespaceSpecifier" ? "*" : sp.imported.type === "Identifier" ? sp.imported.name : sp.imported.value;
        return { source: stmt.source.value, imported };
      }
    }
  }
  return null;
}

/**
 * `client.identify(...)` where the receiver's type is written and imported from a package: a
 * parameter (`client: PostHog` with `import type {
 * PostHog } from "<package>"`, or `client: import("<package>").PostHog`), a variable (`let client:
 * PostHog | null`), a class field read through `this` (`private client: PostHog`, a constructor's
 * parameter property), a function's return type (`getClient(): PostHog | null`, then
 * `getClient()?.identify`, or a `const client = getClient()` with no type of its own), or `as`
 * (`(x as PostHog).identify`). A union counts when its one member
 * that is not `null`, `undefined` or `void` names the type. The callee is that package's type plus
 * the member path, or null. Only a StaticResolver knows bindings (the per-file reading's resolver is
 * one too). A written type is not a runtime fact: the callers never tie such a call and never report
 * it above "unresolved".
 */
export function typedParameterCallee(resolver: Resolver, file: RelPath, callee: BabelNode): CalleeRef | null {
  if (!(resolver instanceof StaticResolver)) return null;
  const path: string[] = [];
  let raw = callee;
  let n = unwrap(raw);
  while (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
    const key = keyName(n.property as BabelNode, n.computed);
    if (key === null) return null;
    path.unshift(key);
    raw = n.object as BabelNode;
    const cast = castType(raw);
    if (cast !== null) return withPath(typeRef(resolver, file, cast), path);
    n = unwrap(raw);
  }
  if (path.length === 0) return null;
  if (n.type === "Identifier") {
    const b = resolver.bindingOf(file, n);
    if (b === null || (b.kind !== "param" && b.kind !== "var")) return null;
    const written = annotationOf(b.node);
    if (written !== undefined || b.kind !== "var") return withPath(typeRef(resolver, file, written), path);
    // `const client = getClient()` with no type of its own: the type written as the function's return type.
    if (b.declKind !== "const" || b.init === null || b.steps.length > 0) return null;
    const init = unwrap(b.init);
    if (init.type === "AwaitExpression" && init.argument != null) return withPath(returnTypeRef(resolver, file, unwrap(init.argument as BabelNode), true), path);
    return withPath(returnTypeRef(resolver, file, init), path);
  }
  if (n.type === "ThisExpression") {
    const field = path[0] as string;
    return withPath(typeRef(resolver, file, fieldType(resolver, file, n, field)), path.slice(1));
  }
  if (n.type === "AwaitExpression" && n.argument != null) return withPath(returnTypeRef(resolver, file, unwrap(n.argument as BabelNode), true), path);
  return withPath(returnTypeRef(resolver, file, n), path);
}

/**
 * `getClient()`: the type written as the called function's return type, as typeRef reads it, or null.
 * `awaited`: the call is awaited, so a `Promise<T>` or `PromiseLike<T>` return type (an async
 * getter's) gives T.
 */
function returnTypeRef(resolver: StaticResolver, file: RelPath, n: BabelNode, awaited = false): CalleeRef | null {
  if (n.type !== "CallExpression" && n.type !== "OptionalCallExpression") return null;
  const c = unwrap(n.callee as BabelNode);
  const b = c.type === "Identifier" ? resolver.bindingOf(file, c) : null;
  const fn = b === null ? null : resolver.functionOfBinding(file, b);
  if (fn === null) return null;
  const written = annotationOf(fn.fn, "returnType");
  return typeRef(resolver, fn.file, awaited ? awaitedType(written) : written);
}

/** `Promise<T>` / `PromiseLike<T>` -> T (the global types); any other type as written. */
function awaitedType(t: BabelNode | undefined): BabelNode | undefined {
  if (t === undefined || t.type !== "TSTypeReference" || t.typeName.type !== "Identifier" || !["Promise", "PromiseLike"].includes(t.typeName.name)) return t;
  const params = (t as { typeArguments?: { params: BabelNode[] } | null }).typeArguments?.params ?? [];
  return params.length === 1 ? params[0] : t;
}

function withPath(ref: CalleeRef | null, path: readonly string[]): CalleeRef | null {
  return ref === null || path.length === 0 ? null : { module: ref.module, path: [...ref.path, ...path] };
}

/** The type written on a node's annotation field (`typeAnnotation`, or a function's `returnType`). */
function annotationOf(node: BabelNode, field: "typeAnnotation" | "returnType" = "typeAnnotation"): BabelNode | undefined {
  const target = node.type === "AssignmentPattern" ? (node.left as BabelNode) : node.type === "TSParameterProperty" ? (node.parameter as BabelNode) : node;
  const a = (target as unknown as Record<string, { type: string; typeAnnotation?: BabelNode } | null | undefined>)[field];
  return a?.type === "TSTypeAnnotation" ? a.typeAnnotation : undefined;
}

/** `x as T`, `<T>x`, `x satisfies T`: the written type (before unwrap drops it). */
function castType(raw: BabelNode): BabelNode | null {
  let n: BabelNode = raw;
  while (n.type === "ParenthesizedExpression" || n.type === "TSNonNullExpression") n = n.expression as BabelNode;
  if (n.type === "TSAsExpression" || n.type === "TSTypeAssertion" || n.type === "TSSatisfiesExpression") return n.typeAnnotation as BabelNode;
  return null;
}

/** The written type of the field `this.<field>` reads: the class property, or a constructor's parameter property. */
function fieldType(resolver: StaticResolver, file: RelPath, self: BabelNode, field: string): BabelNode | undefined {
  const idx = resolver.index(file);
  if (idx === null) return undefined;
  let member: BabelNode = self;
  let p = idx.parentOf(self);
  // `this` inside a function that is not an arrow is that function's own.
  while (p !== null && p.type !== "ClassBody") {
    if (p.type === "FunctionDeclaration" || p.type === "FunctionExpression" || p.type === "ObjectMethod") return undefined;
    member = p;
    p = idx.parentOf(p);
  }
  if (p === null || p.type !== "ClassBody") return undefined;
  // In a static member `this` is the class: only a static field is read there, and only an instance field elsewhere.
  const inStatic = member.type === "StaticBlock" || (member as { static?: boolean }).static === true;
  for (const m of p.body) {
    if ((m.type === "ClassProperty" || m.type === "ClassAccessorProperty") && !m.computed && m.static === inStatic && keyName(m.key as BabelNode, false) === field) return annotationOf(m as BabelNode);
    if (m.type === "ClassMethod" && m.kind === "constructor" && !inStatic) {
      for (const param of m.params) {
        if (param.type !== "TSParameterProperty") continue;
        const inner = param.parameter.type === "AssignmentPattern" ? param.parameter.left : param.parameter;
        if (inner.type === "Identifier" && inner.name === field) return annotationOf(param as BabelNode);
      }
    }
  }
  return undefined;
}

const NULLISH_TYPES: ReadonlySet<string> = new Set(["TSNullKeyword", "TSUndefinedKeyword", "TSVoidKeyword"]);

/** A written type as a package's export path (`PostHog` imported from "posthog-node" -> posthog-node [PostHog]), or null. */
function typeRef(resolver: StaticResolver, file: RelPath, t: BabelNode | undefined): CalleeRef | null {
  if (t === undefined) return null;
  if (t.type === "TSUnionType") {
    const rest = t.types.filter((m) => !NULLISH_TYPES.has(m.type));
    return rest.length === 1 ? typeRef(resolver, file, rest[0] as BabelNode) : null;
  }
  // `client: import("pkg").PostHog`: the type's package is written in place.
  if (t.type === "TSImportType") {
    const source = (t as { source?: BabelNode | null }).source;
    const q = (t as { qualifier?: BabelNode | null }).qualifier;
    if (source == null || source.type !== "StringLiteral" || source.value.startsWith(".") || q == null || q.type !== "Identifier") return null;
    return { module: source.value, path: [q.name] };
  }
  if (t.type !== "TSTypeReference") return null;
  const typeName = t.typeName as BabelNode;
  // `PostHog` (a named or default import) or `ns.PostHog` (a namespace import).
  const head = typeName.type === "Identifier" ? typeName : typeName.type === "TSQualifiedName" && typeName.left.type === "Identifier" ? (typeName.left as BabelNode) : null;
  if (head === null || head.type !== "Identifier") return null;
  const value = resolver.bindingOf(file, head);
  const tb = value !== null && value.kind === "import" ? { source: value.source, imported: value.imported } : value === null ? typeImport(resolver, file, head.name) : null;
  if (tb === null || tb.source.startsWith(".")) return null;
  const typePath = typeName.type === "TSQualifiedName" ? (tb.imported === "*" ? [typeName.right.name] : null) : tb.imported === "*" ? null : [tb.imported];
  if (typePath === null) return null;
  return { module: tb.source, path: typePath };
}

/**
 * `analytics.identify(...)` where `analytics` is one of the vendor's global names (Segment's
 * `analytics`) bound to an import of the project's own code that does not lead to a vendor package (a local module exporting a
 * proxy or a lazily loaded instance): the call as that global's method,
 * by its name only, as an init written as a global path is. Null otherwise, and never for a call the
 * resolver traced to a vendor package.
 */
function globalByName(resolver: Resolver, file: RelPath, callee: BabelNode, traced: CalleeRef | null, roots: { modules: readonly string[]; globals: ReadonlySet<string> }): CalleeRef | null {
  if (!(resolver instanceof StaticResolver)) return null;
  // The receiver followed into a package (another SDK's instance exported under the same name) is that package's.
  if (traced !== null && traced.module !== null && !traced.module.startsWith(".") && resolver.projectModule(file, traced.module) === null) return null;
  const c = unwrap(callee);
  if (c.type !== "MemberExpression" && c.type !== "OptionalMemberExpression") return null;
  const method = keyName(c.property as BabelNode, c.computed);
  const root = unwrap(c.object as BabelNode);
  if (method === null || root.type !== "Identifier" || !roots.globals.has(root.name)) return null;
  const b = resolver.bindingOf(file, root);
  if (b === null || b.kind !== "import") return null;
  // Only an import of the project's own code: a package (this vendor's, another vendor's, any other) says what it is.
  const source = b.source;
  if (roots.modules.some((m) => source === m || source.startsWith(`${m}/`)) || resolver.projectModule(file, source) === null) return null;
  return { module: null, path: [root.name, method] };
}

/**
 * The object a member call is made on, as a key (CallSite.receiver): the binding a name refers to, or
 * the `new` that builds the object, through a chain of calls on it (`x.set(..).set(..)`). Undefined
 * for any other receiver.
 */
function receiverKey(resolver: Resolver, file: RelPath, callee: BabelNode): string | undefined {
  const c = unwrap(callee);
  if (c.type !== "MemberExpression" && c.type !== "OptionalMemberExpression") return undefined;
  return objectKey(resolver, file, c.object as BabelNode);
}

/** The object an expression is, as a key in the form of CallSite.receiver; undefined when not known. */
function objectKey(resolver: Resolver, file: RelPath, node: BabelNode): string | undefined {
  let o = unwrap(node);
  while (o.type === "CallExpression" || o.type === "OptionalCallExpression") {
    const inner = unwrap(o.callee as BabelNode);
    if (inner.type !== "MemberExpression" && inner.type !== "OptionalMemberExpression") return undefined;
    o = unwrap(inner.object as BabelNode);
  }
  let at: BabelNode | null = null;
  if (o.type === "NewExpression") at = o;
  else if (o.type === "Identifier" && resolver instanceof StaticResolver) at = resolver.bindingOf(file, o)?.node ?? null;
  if (at === null) return undefined;
  const l = locOf(file, at);
  return `${l.file}:${l.startLine}:${l.startColumn}`;
}

/**
 * RuleInput.objectPasses: the calls in an object's own file that take it as an argument (an
 * Amplitude Identify object sent with `identify` or `groupIdentify`), read once per file.
 */
export function createObjectPasses(o: { facts: readonly FileFacts[]; resolver: Resolver }): (object: string) => readonly ObjectPass[] {
  const byFile = new Map<RelPath, Map<string, ObjectPass[]>>();
  return (object) => {
    const m = /^(.*):\d+:\d+$/.exec(object);
    if (m === null) return [];
    const file = m[1] as RelPath;
    let passes = byFile.get(file);
    if (passes === undefined) {
      passes = new Map();
      byFile.set(file, passes);
      const own = passes;
      for (const f of o.facts) {
        if (f.file !== file) continue;
        for (const { ast } of f.asts) {
          walk(ast.program, (node) => {
            if (!CALLS.has(node.type)) return;
            const call = node as unknown as { callee: Parameters<typeof lastName>[0]; arguments: BabelNode[] };
            const method = lastName(call.callee);
            if (method === null) return;
            call.arguments.forEach((arg, argIndex) => {
              const key = objectKey(o.resolver, f.file, arg);
              if (key !== undefined) own.set(key, [...(own.get(key) ?? []), { method, argIndex, location: locOf(f.file, node) }]);
            });
          });
        }
      }
    }
    return passes.get(object) ?? [];
  };
}

/** The inits a call or an element of a vendor can be tied to: real sites, not snippets in strings or untied later calls. */
export function tieableInits(inits: readonly ResolvedInit[], vendor: VendorId): ResolvedInit[] {
  return inits.filter((i) => i.site.vendor === vendor && !i.site.inString && i.site.untiedCall !== true);
}

/**
 * The inits a call's tie may count: only those of the package and instance the call is made on, as far as
 * code and the knowledge base prove it. A call on an object its package itself exports, one that an init
 * shape of the vendor is a method of (`posthog.identify` on posthog-js's default export, which
 * `posthog.init` sets up in place), is made on that object; an init of another package that builds an
 * instance of its own with `new` (a posthog-node client made inside a function) builds another object
 * that this package's export never is, so it is no candidate for the call's tie, as a first or a second
 * one. Every other init stays a candidate: a call on a hook's or a factory's result, on a module function
 * or on a global may be on an instance the scan does not trace; an instance of the call's own package or
 * of no known package (a script tag) may be the one its export forwards to; two candidates leave it untied.
 */
export function tieCandidates(kb: KnowledgeBase, vendor: VendorId, callee: CalleeRef, inits: readonly ResolvedInit[]): readonly ResolvedInit[] {
  if (callee.module === null || !onExportedInstance(kb, vendor, callee)) return inits;
  const own = packageName(callee.module);
  return inits.filter((i) => !(buildsOwnInstance(kb, i) && i.site.package !== null && i.site.package !== own));
}

/** Whether the call is made on an export of its own module that an init shape of the vendor (kind call, role init) is a method of. */
function onExportedInstance(kb: KnowledgeBase, vendor: VendorId, callee: CalleeRef): boolean {
  const module = callee.module;
  const object = callee.path.slice(0, -1);
  if (module === null || object.length === 0) return false;
  return (vendorOf(kb, vendor)?.initShapes ?? []).some((s) => {
    const m = s.match;
    if (m === undefined || m.kind !== "call" || (m.role ?? "init") !== "init" || !s.importFrom.includes(module)) return false;
    return m.exportPaths.some((e) => e.length === object.length + 1 && object.every((k, i) => e[i] === k));
  });
}

/** Whether an init site is an init shape that builds its own instance (`new`, role init). */
function buildsOwnInstance(kb: KnowledgeBase, init: ResolvedInit): boolean {
  const m = vendorOf(kb, init.site.vendor)?.initShapes.find((s) => s.id === init.site.shapeId)?.match;
  return m !== undefined && m.kind === "new" && (m.role ?? "init") === "init";
}

/**
 * A site that is an integration built outside any init (`replayIntegration(...)` in a file of its own,
 * a knowledge-base shape of role "integration"): it decides nothing about whether the SDK runs.
 */
export function integrationOnlySite(kb: KnowledgeBase, init: ResolvedInit): boolean {
  const m = vendorOf(kb, init.site.vendor)?.initShapes.find((s) => s.id === init.site.shapeId)?.match;
  return m !== undefined && (m.kind === "call" || m.kind === "new") && m.role === "integration";
}

/**
 * Whether an init runs when the code that loads it runs, so that a call can be tied to it (the on-load
 * rule). An init inside a callback (an event listener,
 * `useEffect(f)`, `onConsent(() => ...)`, any function written as an argument) does not: it runs when
 * something else calls it, so a call beside it, even in the same callback body, proves nothing about it
 * at `code`. One inside a named function does when a call the walk can follow runs the function
 * (TieSides.anchors, plain reading: a function only passed on, to a listener for one, has no anchor).
 * The use reader follows functions in module files only; in a page's own `<script>` (pageScriptRuns)
 * a function runs at load only when it is invoked in place or called by name where the page's code
 * runs at load, so a named function passed to a listener does not.
 */
export function runsAtLoad(init: ResolvedInit, sides?: TieSides, facts?: readonly FileFacts[]): boolean {
  const kinds = init.site.conditions.map((c) => c.kind);
  if (kinds.includes("callback")) return false;
  if (!kinds.includes("function")) return true;
  const page = facts === undefined ? null : pageScriptRuns(facts, init);
  if (page !== null) return page;
  if (sides === undefined) return true;
  return sides.anchors({ id: init.site.id, at: init.site.location }).length > 0;
}

/** A component file's `<script>` runs per component, not with a page: pageScriptRuns leaves it alone. */
const COMPONENT_FILE = /\.(?:vue|svelte)$/i;
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["window", "self", "globalThis"]);

/**
 * The function around a node that runs neither in place (`(function () { ... })()`) nor as the load
 * handler of a script element its own snippet creates (scriptLoadHandler), or null at the top of the block.
 */
function holdingFunction(chain: readonly BabelNode[]): BabelNode | null {
  for (let i = chain.length - 1; i >= 0; i--) {
    const n = chain[i] as BabelNode;
    if (isFunctionNode(n) && !invokedInPlace(chain.slice(0, i), n) && !scriptLoadHandler(chain.slice(0, i), n)) return n;
  }
  return null;
}

const LOAD_HANDLERS: ReadonlySet<string> = new Set(["onload", "onreadystatechange"]);

/**
 * Whether a function is the `onload` / `onreadystatechange` handler of a script element that the same
 * snippet creates: `n = d.createElement("script"), n.onload = n.onreadystatechange = function () { ... }`,
 * the element created in the same function (or at the top of the same script) as the handler is set,
 * by `createElement` with the text "script" (written, or a parameter of a function invoked in place
 * with "script" as its argument). The page loads the script it inserts, so the handler runs at load
 * like the snippet around it. Any other listener is a function passed on.
 */
function scriptLoadHandler(ancestors: readonly BabelNode[], fn: BabelNode): boolean {
  const elements = new Set<string>();
  let child = fn;
  let i = ancestors.length - 1;
  for (;;) {
    while (i >= 0 && unwrap(ancestors[i] as BabelNode) !== ancestors[i]) child = ancestors[i--] as BabelNode;
    const parent = ancestors[i] as BabelNode | undefined;
    if (parent?.type !== "AssignmentExpression" || parent.operator !== "=" || unwrap(parent.right as BabelNode) !== unwrap(child)) break;
    const left = parent.left as BabelNode;
    if (left.type !== "MemberExpression" || left.object.type !== "Identifier") break;
    const name = keyName(left.property as BabelNode, left.computed);
    if (name === null || !LOAD_HANDLERS.has(name)) break;
    elements.add(left.object.name);
    child = parent;
    i--;
  }
  if (elements.size === 0) return false;
  // The scope the handler is set in: the nearest function around it, or the script's program.
  let s = i;
  while (s >= 0 && !isFunctionNode(ancestors[s] as BabelNode)) s--;
  const scope = (s >= 0 ? ancestors[s] : ancestors[0]) as BabelNode | undefined;
  if (scope === undefined) return false;
  const isScriptText = (arg: BabelNode | undefined): boolean => {
    if (arg === undefined) return false;
    const a = unwrap(arg);
    if (a.type === "StringLiteral") return a.value.toLowerCase() === "script";
    if (a.type !== "Identifier" || s < 0) return false;
    // A parameter of the scope function, which is invoked in place with "script" at that position.
    const params = (scope as { params?: BabelNode[] }).params ?? [];
    const at = params.findIndex((p) => p.type === "Identifier" && p.name === a.name);
    if (at < 0 || !invokedInPlace(ancestors.slice(0, s), scope)) return false;
    let k = s - 1;
    while (k >= 0 && unwrap(ancestors[k] as BabelNode) !== ancestors[k]) k--;
    const call = ancestors[k] as BabelNode | undefined;
    if (call === undefined || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression")) return false;
    const given = call.arguments[at] as BabelNode | undefined;
    return given !== undefined && unwrap(given).type === "StringLiteral" && (unwrap(given) as { value: string }).value.toLowerCase() === "script";
  };
  const creates = (target: BabelNode, value: BabelNode | null | undefined): boolean => {
    if (target.type !== "Identifier" || !elements.has(target.name) || value === null || value === undefined) return false;
    const v = unwrap(value);
    if (v.type !== "CallExpression") return false;
    const callee = unwrap(v.callee as BabelNode);
    if (callee.type !== "MemberExpression" || keyName(callee.property as BabelNode, callee.computed) !== "createElement") return false;
    return isScriptText(v.arguments[0] as BabelNode | undefined);
  };
  let found = false;
  walk(scope, (node) => {
    if (found) return false;
    if (node !== scope && isFunctionNode(node)) return false;
    if (node.type === "AssignmentExpression" && node.operator === "=" && creates(node.left as BabelNode, node.right as BabelNode)) found = true;
    if (node.type === "VariableDeclarator" && creates(node.id as BabelNode, node.init as BabelNode | null)) found = true;
    return undefined;
  });
  return found;
}

/** The name a page function is called by (a declaration, a variable, `window.<name> = ...`), or null. */
function pageFunctionName(ancestors: readonly BabelNode[], fn: BabelNode): string | null {
  const own = (fn as { id?: { name?: string } | null }).id?.name;
  if (fn.type === "FunctionDeclaration" && typeof own === "string") return own;
  let i = ancestors.length - 1;
  while (i >= 0 && unwrap(ancestors[i] as BabelNode) !== ancestors[i]) i--;
  const parent = ancestors[i] as BabelNode | undefined;
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier" && parent.init !== null && unwrap(parent.init as BabelNode) === fn) return parent.id.name;
  if (parent?.type === "AssignmentExpression" && unwrap(parent.right as BabelNode) === fn) {
    const left = parent.left as BabelNode;
    if (left.type === "Identifier") return left.name;
    if (left.type === "MemberExpression" && left.object.type === "Identifier" && GLOBAL_OBJECTS.has(left.object.name)) return keyName(left.property as BabelNode, left.computed);
  }
  return null;
}

/**
 * For an init in a page's own `<script>` (an HTML page or template, not a module file or a component
 * file's script), whether each function around it runs when the page loads: one invoked in place runs
 * where it is written; a named one (declaration, variable, `window.<name> = ...`) when a script of
 * the page that runs at load calls it by name (`start()`, `window.start()`) in the same place the
 * function is written (the top of a script, or the function around it). The `onload` /
 * `onreadystatechange` handler of a script element the same snippet creates runs at load too
 * (scriptLoadHandler), and so does a function called by name from it. A function only passed on
 * (`addEventListener("load", start)`, `setTimeout(start)`), a method, or one never called does not.
 * Null when the init is not in such a script (the use reader decides).
 */
export function pageScriptRuns(facts: readonly FileFacts[], init: ResolvedInit): boolean | null {
  const file = init.site.location.file;
  if (COMPONENT_FILE.test(file) || /\.(?:[cm]?[jt]sx?)$/.test(file)) return null;
  const f = facts.find((x) => x.file === file);
  if (f === undefined) return null;
  const scripts = f.asts.filter(({ block }) => block.origin === "script-tag");
  if (scripts.length === 0) return null;
  const same = (a: SourceLocation, b: SourceLocation): boolean => a.startLine === b.startLine && a.startColumn === b.startColumn;
  const functions = init.site.conditions.filter((c) => c.kind === "function");
  // Calls by name in the scripts that run at load (no markup around them), with the function holding each.
  const atLoad = scripts.filter(({ block }) => (block.enclosing ?? []).length === 0);
  const calls: { name: string; holder: BabelNode | null }[] = [];
  for (const { ast } of atLoad) {
    walk(ast.program, (node, ancestors) => {
      if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return;
      const callee = unwrap(node.callee as BabelNode);
      let name: string | null = null;
      if (callee.type === "Identifier") name = callee.name;
      else if (callee.type === "MemberExpression" && callee.object.type === "Identifier" && GLOBAL_OBJECTS.has(callee.object.name)) name = keyName(callee.property as BabelNode, callee.computed);
      if (name !== null) calls.push({ name, holder: holdingFunction(ancestors as BabelNode[]) });
    });
  }
  for (const c of functions) {
    let found: { fn: BabelNode; ancestors: BabelNode[] } | null = null;
    for (const { ast } of scripts) {
      walk(ast.program, (node, ancestors) => {
        if (found !== null) return false;
        if (isFunctionNode(node) && same(locOf(file, node), c.location)) found = { fn: node, ancestors: [...(ancestors as BabelNode[])] };
        return undefined;
      });
      if (found !== null) break;
    }
    if (found === null) return null;
    const { fn, ancestors } = found as { fn: BabelNode; ancestors: BabelNode[] };
    if (invokedInPlace(ancestors, fn) || scriptLoadHandler(ancestors, fn)) continue;
    const name = pageFunctionName(ancestors, fn);
    if (name === null) return false;
    const holder = holdingFunction(ancestors);
    if (!calls.some((x) => x.name === name && x.holder === holder)) return false;
  }
  return true;
}

/**
 * The init a call in `file` is tied to (tieToInit), and the init it would have been tied to but for
 * runsAtLoad (the init runs only when a callback or a function nothing runs at load calls it): the call
 * is then tied to none. A tie is only ever removed here, never moved to another init.
 */
export function tieCall(
  inits: readonly ResolvedInit[],
  file: RelPath,
  sharesEntry: (initFile: RelPath, file: RelPath) => boolean,
  sides?: TieSides,
  kb?: KnowledgeBase,
  facts?: readonly FileFacts[],
): { initId: string | null; notOnLoad?: ResolvedInit } {
  const id = tieToInit(inits, file, sharesEntry, sides, "call", kb);
  const init = id === null ? undefined : inits.find((i) => i.site.id === id);
  return init === undefined || runsAtLoad(init, sides, facts) ? { initId: id } : { initId: null, notOnLoad: init };
}

/**
 * The init a fact in `file` (a call, a marker on an element) is tied to, or null: the vendor's only init
 * in the file, else its only init whose file one entry loads together with `file` (`sharesEntry`,
 * EvidenceReach.countsFor). Where a side applies (`sides`, reach.ts TieSides: same-side tying and
 * Next.js sides), the inits that cover `file` by side count, and an init on another
 * side never counts through a shared entry: a client init file covers the project's client-side files, a
 * server init its App Router server-side files, an edge init those only on a route that may run on the
 * Edge runtime. A marker on an element (`what` "element", RuleInput.initFor) is in the page whichever
 * side rendered it: the client init file covers it in any file a page entry reaches, server and edge
 * inits never. An init inside a function runs where the function is used, not wherever its module is
 * loaded: its anchors (TieSides.anchors) stand for its file in both rules. `inits` are the vendor's
 * tieable inits (tieableInits). With `kb`, the real inits are tried first and the integration-only sites
 * (integrationOnlySite) only when no real init ties. The extended and competing readings (TieReading)
 * only add candidates, as the comments below say.
 */
export function tieToInit(
  inits: readonly ResolvedInit[],
  file: RelPath,
  sharesEntry: (initFile: RelPath, file: RelPath) => boolean,
  sides?: TieSides,
  what: "call" | "element" = "call",
  kb?: KnowledgeBase,
): string | null {
  if (kb !== undefined) {
    // A real init before any integration-only site: an
    // integration in the call's own file says nothing about the init that runs the SDK, so it is
    // tied to only when no real init ties.
    const real = inits.filter((i) => !integrationOnlySite(kb, i));
    if (real.length < inits.length) {
      const id = tieToInit(real, file, sharesEntry, sides, what);
      return id !== null ? id : tieToInit(inits.filter((i) => integrationOnlySite(kb, i)), file, sharesEntry, sides, what);
    }
  }
  if (inits.length === 0) return null;
  const same = inits.filter((i) => i.site.location.file === file);
  const tie = (i: ResolvedInit) => ({ id: i.site.id, at: i.site.location });
  const ties = inits.map(tie);
  const linkedIds = (wide: boolean, reading: TieReading): Set<string> => {
    let linked = same;
    if (same.length === 0) {
      // Where an init runs (TieSides.anchors): its own file, or the files that call the function holding it.
      const anchors = (i: ResolvedInit): readonly RelPath[] => (sides === undefined ? [i.site.location.file] : sides.anchors(tie(i), wide, reading));
      const sel = sides === undefined ? null : sides.select(ties, file, what, wide, reading);
      linked =
        sel === null
          ? inits.filter((i) => anchors(i).some((a) => sharesEntry(a, file)))
          : inits.filter((i) => sel.covering.has(i.site.id) || (sel.through.get(i.site.id) ?? []).some((a) => sharesEntry(a, file)));
    }
    return new Set(linked.map((i) => i.site.id));
  };
  // The extended reading (TieReading: a module a framework init file loads covers its side; workspace
  // packages imported by name are followed) only adds candidates: every init
  // either reading ties counts, so two make the call untied, and it ties where the plain reading tied
  // none. The competing reading (a module a client init file loads only lazily covers too) can only
  // leave a call untied: its inits count once a tie is found, never to make one.
  const ext = same.length === 0 && sides !== undefined && sides.differs(ties, "extended");
  const compete = same.length === 0 && sides !== undefined && sides.differs(ties, "competing");
  const pick = (wide: boolean): string | null => {
    const ids = linkedIds(wide, "plain");
    if (ext) for (const x of linkedIds(wide, "extended")) ids.add(x);
    if (ids.size !== 1) return null;
    if (compete) for (const x of linkedIds(wide, "competing")) ids.add(x);
    return ids.size === 1 ? ([...ids][0] as string) : null;
  };
  const id = pick(false);
  if (id !== null && same.length > 0) return sides !== undefined && maybeElsewhereCompetes(inits, file, sharesEntry, sides, what) ? null : id;
  // An init whose function may also run where the walk cannot follow is counted at its own file and at
  // every file that loads it too: the call stays untied unless the same single init ties either way
  // (such a reference never raises).
  if (id === null || same.length > 0 || sides === undefined || !(sides.unsure(ties) || ((ext || compete) && sides.unsure(ties, "extended")))) return id;
  return pick(true) === id ? id : null;
}

/**
 * The wide reading for a call in a file with its own init: an init in another file whose function may also run
 * where the walk cannot follow (TieSides.unsure) is counted at every file that loads it, so where one
 * of those files is loaded together with the call's file (or covers it by side), it is a second
 * candidate and the call is untied (with two candidates, at most "unresolved"). A framework init file
 * that covers the file keeps priority over an init inside a function (TieSides.select).
 * Only ever unties: the plain, extended and competing readings each only add candidates.
 */
function maybeElsewhereCompetes(
  inits: readonly ResolvedInit[],
  file: RelPath,
  sharesEntry: (initFile: RelPath, file: RelPath) => boolean,
  sides: TieSides,
  what: "call" | "element",
): boolean {
  const tie = (i: ResolvedInit) => ({ id: i.site.id, at: i.site.location });
  const others = inits.filter((i) => i.site.location.file !== file && (sides.unsure([tie(i)]) || sides.unsure([tie(i)], "extended")));
  if (others.length === 0) return false;
  const ties = inits.map(tie);
  const readings: TieReading[] = ["plain"];
  if (sides.differs(ties, "extended")) readings.push("extended");
  if (sides.differs(ties, "competing")) readings.push("competing");
  for (const reading of readings) {
    const sel = sides.select(ties, file, what, true, reading);
    for (const i of others) {
      const linked =
        sel === null
          ? sides.anchors(tie(i), true, reading).some((a) => sharesEntry(a, file))
          : sel.covering.has(i.site.id) || (sel.through.get(i.site.id) ?? []).some((a) => sharesEntry(a, file));
      if (linked) return true;
    }
  }
  return false;
}

const CALL_NODES = new WeakMap<object, readonly BabelNode[]>();

/**
 * The JSX elements and calls of a parsed block, in walk order, collected once: every vendor's call
 * sites are read from the same list instead of walking the block again per vendor.
 */
function callNodes(ast: { program: BabelNode }): readonly BabelNode[] {
  let nodes = CALL_NODES.get(ast);
  if (nodes === undefined) {
    const list: BabelNode[] = [];
    walk(ast.program, (node) => {
      if (node.type === "JSXElement" || CALLS.has(node.type)) list.push(node);
    });
    nodes = list;
    CALL_NODES.set(ast, nodes);
  }
  return nodes;
}

export function createCallSites(o: CallSiteOptions): (vendor: VendorId, methods: readonly string[]) => readonly CallSite[] {
  const cache = new Map<string, readonly CallSite[]>();
  return (vendor, methods) => {
    const key = `${vendor}\0${[...methods].sort().join("\0")}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const wanted = new Set(methods);
    const roots = vendorRoots(o.kb, vendor);
    // Every vendor's packages and globals: a call traced to another vendor is that vendor's, never this one's by name.
    const allRoots = everyVendorRoots(o.kb);
    const inits = tieableInits(o.inits, vendor);
    const commands = commandGlobals(o.kb);
    const out: CallSite[] = [];
    for (const f of o.facts) {
      for (const { block, ast } of f.asts) {
        // A default export is called by whatever local name its import gives it, so a block that
        // imports or requires anything is read when a data call is the default export's own call.
        if (![...wanted].some((n) => block.code.includes(n)) && !(wanted.has("default") && /\bimport\b|\brequire\s*\(/.test(block.code))) continue;
        for (const node of callNodes(ast)) {
          if (node.type === "JSXElement") {
            // A vendor component's element (`<Provider context={user}>`): React calls it with its
            // props, so it is a call site with the props as argument 0, tied as a call is.
            const tag = node.openingElement.name as BabelNode;
            const written = jsxLastName(tag);
            const name = written !== null && wanted.has(written) ? written : importedName(o.resolver, f.file, tag, wanted);
            if (name === null) continue;
            const callee = o.resolver.resolveCallee({ file: f.file, node: tag });
            if (callee === null || callee.path[callee.path.length - 1] !== name || !ofVendor(callee, roots)) continue;
            const location = locOf(f.file, node);
            const args = [jsxProps(o.resolver, f.file, node)];
            const conditions = onLoadConditions(f.file, ast, node, block.enclosing ?? []);
            const own = inits.find((i) => i.site.location.file === location.file && i.site.location.startLine === location.startLine && i.site.location.startColumn === location.startColumn);
            if (own !== undefined) {
              out.push({ vendor, method: name, callee, args, location, conditions, initId: own.site.id });
              continue;
            }
            const { initId, notOnLoad } = tieCall(inits, f.file, o.sharesEntry, o.sides, o.kb);
            out.push({ vendor, method: name, callee, args, location, conditions, initId, ...(notOnLoad === undefined ? {} : { initNotOnLoad: notOnLoad.site.location }) });
            continue;
          }
          if (!CALLS.has(node.type)) continue;
          const call = node as unknown as { callee: Parameters<typeof lastName>[0]; arguments: unknown[] };
          const written = lastName(call.callee);
          // A command (`fbq('init', ...)`, `_paq.push(['setUserId', id])`; KbVendor.commands) is named by
          // its command, not its written name, and its arguments are the ones the command's rows index.
          const read = written !== null && (commands.has(written) || mayBeExportedCommand(o.kb, call.arguments)) ? readCommand(o.kb, o.resolver.resolveCallee({ file: f.file, node }), call.arguments) : null;
          const command = read === null ? null : read.callee;
          const commandName = command === null ? null : (command.path[command.path.length - 1] as string);
          // A name bound by an import is the name it is imported as (`import Intercom from "<package>"`
          // calls the default export, whatever other method is also written `Intercom`).
          const imported = importedName(o.resolver, f.file, call.callee as unknown as BabelNode, wanted);
          const name =
            commandName !== null && command !== null && wanted.has(commandName)
              ? commandName
              : imported !== null
                ? imported
                : written !== null && wanted.has(written)
                  ? written
                  : null;
          if (name === null) continue;
          const traced = command !== null ? command : o.resolver.resolveCallee({ file: f.file, node });
          // A receiver traced to no vendor (a getter whose returns cannot be followed, a cast) may still be
          // written with the vendor's type, or be one of its global names imported from the project's code.
          const typed = traced === null || !ofVendor(traced, allRoots) ? typedParameterCallee(o.resolver, f.file, call.callee as unknown as BabelNode) : null;
          const named = typed === null && (traced === null || !ofVendor(traced, allRoots)) ? globalByName(o.resolver, f.file, call.callee as unknown as BabelNode, traced, roots) : null;
          const callee = typed ?? named ?? traced;
          if (callee === null || callee.path[callee.path.length - 1] !== name || !ofVendor(callee, roots)) continue;
          const location = locOf(f.file, node);
          const args = ((read?.args ?? call.arguments) as Parameters<Resolver["resolve"]>[0]["node"][]).map((a) => o.resolver.resolve({ file: f.file, node: a }));
          const conditions = onLoadConditions(f.file, ast, node, block.enclosing ?? []);
          const receiver = receiverKey(o.resolver, f.file, call.callee as unknown as BabelNode);
          const on = receiver === undefined ? {} : { receiver };
          if (typed !== null) {
            // A type annotation is not a runtime fact: never tied, never above "unresolved" (A12).
            out.push({ vendor, method: name, callee, args, location, conditions, untracedImport: typed.module as string, ...on, initId: null });
            continue;
          }
          if (named !== null) {
            // Recognised by its name only: never tied, never above "unresolved" (as an init by name, NEW-Q).
            out.push({ vendor, method: name, callee, args, location, conditions, ...on, initId: null });
            continue;
          }
          if (read !== null && read.instances !== undefined) {
            // A command that names the instance it acts on (KbCommand.instanceFirst, instanceSuffix) is
            // that instance's, not the one its file is tied to: never tied, never above "unresolved".
            out.push({ vendor, method: name, callee, args, location, conditions, ...on, initId: null });
            continue;
          }
          // A call that is itself an init's call (a data call on the constructor that makes the client)
          // belongs to that init, whatever other inits of the vendor its file holds.
          const own = inits.find((i) => i.site.location.file === location.file && i.site.location.startLine === location.startLine && i.site.location.startColumn === location.startColumn);
          if (own !== undefined) {
            out.push({ vendor, method: name, callee, args, location, conditions, ...on, initId: own.site.id });
            continue;
          }
          // W2: a call is never tied to an init that runs only inside a callback; the finding names it.
          // Only an init that can be the object the call is made on is a candidate (tieCandidates).
          const { initId, notOnLoad } = tieCall(tieCandidates(o.kb, vendor, callee, inits), f.file, o.sharesEntry, o.sides, o.kb, o.facts);
          out.push({ vendor, method: name, callee, args, location, conditions, ...on, initId, ...(notOnLoad === undefined ? {} : { initNotOnLoad: notOnLoad.site.location }) });
        }
      }
    }
    const sorted = out.sort(
      (a, b) =>
        (a.location.file < b.location.file ? -1 : a.location.file > b.location.file ? 1 : 0) ||
        a.location.startLine - b.location.startLine ||
        a.location.startColumn - b.location.startColumn,
    );
    cache.set(key, sorted);
    return sorted;
  };
}
