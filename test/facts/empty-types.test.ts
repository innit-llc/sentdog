// The trees a scan keeps lose their type-only subtrees (emptyTypeOnly). No stage may see the
// difference: the walk gives the same nodes before and after, positions and source text are unchanged,
// and the one direct read inside a type (a parameter's type name) still finds it.

import { describe, expect, it } from "vitest";
import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import { emptyTypeOnly, locOf, registerSource, textOf, walk } from "../../src/facts/ast.ts";
import { wholeFileBlock } from "../../src/extract/extract.ts";
import { parseBlock } from "../../src/parse/parse.ts";

const CODE = [
  'import type { PostHog } from "posthog-js";',
  'import type * as ph from "posthog-js";',
  "interface Options { host: string; mask: { text: boolean; inputs: boolean } }",
  "type Mode = 'on' | 'off';",
  "enum Level { Low = 1, High = 2 }",
  "export function signIn(client: PostHog, other: ph.PostHog, generic: Map<string, PostHog>, mode: Mode = 'on'): void {",
  "  const options = { host: 'https://eu.i.posthog.com' } as Options satisfies Options;",
  "  client.identify(mode, options as unknown as Record<string, unknown>);",
  "  other!.capture<string>('x');",
  "}",
  "export class Recorder<T extends object> implements Partial<Options> {",
  "  constructor(private readonly client: PostHog) {}",
  "  start(): Promise<T | null> { return Promise.resolve(null); }",
  "}",
  "",
].join("\n");

function parsed(): BabelFile {
  const block = wholeFileBlock("src/a.ts", "ts", CODE);
  const outcome = parseBlock(block);
  if (!outcome.ok) throw new Error("the sample did not parse");
  registerSource(outcome.ast, block);
  return outcome.ast;
}

function walked(ast: BabelFile): string[] {
  const out: string[] = [];
  walk(ast as unknown as BabelNode, (node, ancestors) => {
    const l = locOf("src/a.ts", node);
    out.push(`${ancestors.length} ${node.type} ${l.startLine}:${l.startColumn}-${l.endLine}:${l.endColumn} ${textOf(ast, node).slice(0, 40)}`);
  });
  return out;
}

function countNodes(root: unknown): number {
  let n = 0;
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) pending.push(...value);
    else if (typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string") {
      n++;
      for (const [k, v] of Object.entries(value)) if (k !== "loc" && k !== "extra" && typeof v === "object") pending.push(v);
    }
  }
  return n;
}

function params(ast: BabelFile): Record<string, unknown>[] {
  const fn = ast.program.body.find((s) => s.type === "ExportNamedDeclaration") as unknown as { declaration: { params: Record<string, unknown>[] } };
  return fn.declaration.params;
}

describe("emptyTypeOnly", () => {
  it("leaves the walk, the positions and the source text exactly as they were", () => {
    const ast = parsed();
    const before = walked(ast);
    const nodesBefore = countNodes(ast);
    emptyTypeOnly(ast as unknown as BabelNode);
    expect(walked(ast)).toEqual(before);
    expect(countNodes(ast)).toBeLessThan(nodesBefore);
  });

  it("keeps a parameter's type name (A12), plain and namespace-qualified, and drops type arguments", () => {
    const ast = parsed();
    emptyTypeOnly(ast as unknown as BabelNode);
    const [client, other, generic] = params(ast) as { typeAnnotation: { type: string; typeAnnotation: Record<string, unknown> } }[];
    expect(client?.typeAnnotation.type).toBe("TSTypeAnnotation");
    expect(client?.typeAnnotation.typeAnnotation).toMatchObject({ type: "TSTypeReference", typeName: { type: "Identifier", name: "PostHog" } });
    expect(other?.typeAnnotation.typeAnnotation).toMatchObject({
      type: "TSTypeReference",
      typeName: { type: "TSQualifiedName", left: { type: "Identifier", name: "ph" }, right: { type: "Identifier", name: "PostHog" } },
    });
    const g = generic?.typeAnnotation.typeAnnotation as { typeName: { name: string }; typeArguments?: unknown; typeParameters?: unknown };
    expect(g.typeName.name).toBe("Map");
    expect(g.typeArguments ?? g.typeParameters ?? null).toBeNull();
  });

  it("empties declarations that are only types, and keeps the ones that run", () => {
    const ast = parsed();
    emptyTypeOnly(ast as unknown as BabelNode);
    const byType = new Map(ast.program.body.map((s) => [s.type, s as unknown as Record<string, unknown>]));
    expect(byType.get("TSInterfaceDeclaration")?.["body"]).toBeNull();
    expect(byType.get("TSTypeAliasDeclaration")?.["typeAnnotation"]).toBeNull();
    // An enum runs: its declaration keeps its name (members are not walked either way).
    expect((byType.get("TSEnumDeclaration")?.["id"] as { name: string }).name).toBe("Level");
  });
});
