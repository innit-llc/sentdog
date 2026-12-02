// Keys that `x.<key> = ...` adds after `const x = {...}` in the same function before the use are
// possible keys (value unknown, the write's own conditions shown), the object keeps its opaque mark,
// and `delete x.<key>` before the use cancels the claim. Synthetic trees only.

import { describe, expect, it } from "vitest";
import type { Node as BabelNode } from "@babel/types";
import { walk } from "../../src/facts/ast.ts";
import type { ResolvedValue } from "../../src/types.ts";
import { project, type TestProject } from "../facts/helpers.ts";
import { TEST_KB } from "../facts/test-kb.ts";

function probe(p: TestProject, file: string, name = "probe"): ResolvedValue {
  let found: BabelNode | null = null;
  for (const { ast } of p.facts(file).asts) {
    walk(ast.program, (n) => {
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === name && n.init) found = n.init as BabelNode;
    });
  }
  if (found === null) throw new Error(`no ${name}`);
  return p.resolver.resolve({ file, node: found });
}

const keysOf = (v: ResolvedValue): string[] =>
  v.kind === "object" ? (v.possibleKeys ?? []).map((k) => `${k.key}@${k.keyAt.startLine} [${k.conditions.map((c) => `${c.kind} ${c.text}`).join("; ")}]`) : [];

describe("A10: possible keys from member writes", () => {
  it("collects writes before the use in the same function, with their own conditions; delete cancels; later writes and other functions do not count", () => {
    const p = project(
      {
        "a.js": [
          "export function send(client, user) {",
          "  const props = { plan: user.plan };",
          "  if (user.email) props.email = user.email;",
          "  props['full_name'] = user.name;",
          "  props.tmp = 1;",
          "  delete props.tmp;",
          "  [1].forEach(() => { props.inner = 2; });",
          "  const probe = props;",
          "  props.later = 3;",
          "  client.identify(user.id, probe);",
          "}",
        ].join("\n"),
      },
      TEST_KB,
    );
    const v = probe(p, "a.js");
    expect(v.kind).toBe("object");
    if (v.kind !== "object") return;
    expect(v.properties.map((q) => q.key)).toEqual(["plan"]);
    expect(v.opaque.length).toBeGreaterThan(0);
    expect(keysOf(v)).toEqual(["email@3 [if user.email]", "full_name@4 []"]);
  });

  it("a name never written to has no possible keys, and another binding of the same name is not read", () => {
    const p = project(
      {
        "a.js": [
          "const props = { a: 1 };",
          "function other() { const props = {}; props.email = 1; return props; }",
          "const probe = props;",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(keysOf(probe(p, "a.js"))).toEqual([]);
  });

  it("possible keys survive a spread into another object", () => {
    const p = project(
      {
        "a.js": ["function f(u) {", "  const base = {};", "  base.email = u.email;", "  const probe = { ...base, plan: 1 };", "  return probe;", "}"].join("\n"),
      },
      TEST_KB,
    );
    expect(keysOf(probe(p, "a.js"))).toEqual(["email@3 []"]);
  });
});
