// Static audit of the bundle. Reads the bundle's syntax tree, not its text, so a string in the
// knowledge base that mentions `fetch(` is not mistaken for a call.

import { parse } from "@babel/parser";

/**
 * The only modules the bundle may import. Everything else is bundled or forbidden. `node:worker_threads`,
 * `node:os` and `node:v8` since the scan runs in a worker thread with a heap sized from the machine's memory
 * (src/cli/worker.ts: the worker is the bundle itself; test/safety/no-exec.test.ts holds it to that).
 */
export const ALLOWED_IMPORTS: ReadonlySet<string> = new Set(["node:fs", "node:path", "node:util", "node:url", "node:crypto", "node:os", "node:v8", "node:worker_threads"]);

export interface AuditFinding {
  code:
    | "import-not-allowed"
    | "dynamic-import"
    | "require-call"
    | "network-global"
    | "eval"
    | "process-binding"
    | "create-require";
  detail: string;
  line: number;
}

const SKIP_KEYS = new Set(["loc", "start", "end", "extra", "range", "leadingComments", "trailingComments", "innerComments"]);
const NETWORK_GLOBALS = new Set(["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self", "global"]);
const PROCESS_INTERNALS = new Set(["binding", "_linkedBinding", "dlopen"]);

type AnyNode = { type: string; [key: string]: unknown };

function isNode(x: unknown): x is AnyNode {
  return typeof x === "object" && x !== null && typeof (x as { type?: unknown }).type === "string";
}

function lineOf(n: AnyNode): number {
  const loc = n["loc"] as { start?: { line?: number } } | undefined;
  return loc?.start?.line ?? 0;
}

function identName(n: unknown): string | null {
  return isNode(n) && n.type === "Identifier" ? (n["name"] as string) : null;
}

function memberParts(n: AnyNode): { object: string | null; property: string | null } {
  const prop = n["property"];
  const property = n["computed"] ? (isNode(prop) && prop.type === "StringLiteral" ? (prop["value"] as string) : null) : identName(prop);
  return { object: identName(n["object"]), property };
}

export function auditBundleSource(code: string): AuditFinding[] {
  const ast = parse(code, { sourceType: "module" });
  const out: AuditFinding[] = [];
  const stack: unknown[] = [ast.program];
  while (stack.length > 0) {
    const n = stack.pop();
    if (Array.isArray(n)) {
      for (const c of n) stack.push(c);
      continue;
    }
    if (!isNode(n)) continue;
    const line = lineOf(n);
    switch (n.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration": {
        const src = n["source"];
        if (isNode(src)) {
          const value = src["value"] as string;
          if (!ALLOWED_IMPORTS.has(value)) out.push({ code: "import-not-allowed", detail: value, line });
        }
        break;
      }
      case "ImportExpression":
      case "Import":
        out.push({ code: "dynamic-import", detail: "import()", line });
        break;
      case "CallExpression":
      case "NewExpression": {
        const callee = n["callee"];
        const name = identName(callee);
        if (name === "require" || name === "__require") out.push({ code: "require-call", detail: `${name}()`, line });
        if (name === "eval" || name === "Function") out.push({ code: "eval", detail: `${name}()`, line });
        if (name !== null && NETWORK_GLOBALS.has(name)) out.push({ code: "network-global", detail: name, line });
        if (isNode(callee) && callee.type === "MemberExpression") {
          const { object, property } = memberParts(callee);
          if (object !== null && GLOBAL_OBJECTS.has(object) && property !== null && NETWORK_GLOBALS.has(property)) {
            out.push({ code: "network-global", detail: `${object}.${property}`, line });
          }
          if (object === "module" && property === "require") out.push({ code: "require-call", detail: "module.require()", line });
        }
        break;
      }
      case "MemberExpression": {
        const { object, property } = memberParts(n);
        if (object === "process" && property !== null && PROCESS_INTERNALS.has(property)) {
          out.push({ code: "process-binding", detail: `process.${property}`, line });
        }
        break;
      }
      case "Identifier":
        if (n["name"] === "createRequire") out.push({ code: "create-require", detail: "createRequire", line });
        break;
    }
    for (const [key, value] of Object.entries(n)) {
      if (!SKIP_KEYS.has(key) && typeof value === "object" && value !== null) stack.push(value);
    }
  }
  return out.sort((a, b) => a.line - b.line || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** Every module the bundle imports, from esbuild's metafile. */
export function metafileImports(meta: { outputs: Record<string, { imports: { path: string; external?: boolean }[] }> }): string[] {
  const all = new Set<string>();
  for (const output of Object.values(meta.outputs)) for (const imp of output.imports) all.add(imp.path);
  return [...all].sort();
}
