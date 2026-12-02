// The reader of queued command arrays (KbVendor.commands): a command called on a global function, a
// command pushed onto a queue as the push's own arguments, and one pushed as an array, each read as
// the call it stands for. Synthetic knowledge base: no vendor is named.
import { parseExpression } from "@babel/parser";
import type { Node as BabelNode } from "@babel/types";
import { describe, expect, it } from "vitest";
import { callbackGlobal, mayBeExportedCommand, readCommand } from "../../src/facts/command.ts";
import type { KbVendor, KnowledgeBase } from "../../src/types.ts";

const vendor = (commands: KbVendor["commands"]): KnowledgeBase => ({ checked: "2026-01-01", vendors: [{ commands } as unknown as KbVendor] });
const call = (text: string): { args: BabelNode[] } => ({ args: (parseExpression(text) as unknown as { arguments: BabelNode[] }).arguments });
const words = (args: readonly BabelNode[]): string[] => args.map((a) => (a.type === "StringLiteral" ? a.value : a.type));

describe("the command-array reader", () => {
  const kb = vendor([
    { global: ["tq"], args: ["init"] },
    { global: ["aq"], args: ["setUser"], queue: { path: ["aq"], elements: "array" }, asMethod: true },
    { global: ["NS"], args: ["track_forms"], queue: { path: ["NS", "q"], elements: "array" }, asMethod: true },
    { global: ["pq"], args: ["set"], queue: { path: ["pq"], elements: "arguments" } },
  ]);
  it("reads a global function's command with every argument at its written index", () => {
    const r = readCommand(kb, { module: null, path: ["tq"] }, call(`tq("init", id, { a: 1 })`).args);
    expect(r?.callee.path).toEqual(["tq", "init"]);
    expect(words(r?.args ?? [])).toEqual(["init", "Identifier", "ObjectExpression"]);
  });
  it("reads an array pushed onto a queue as the vendor's method call", () => {
    const r = readCommand(kb, { module: null, path: ["aq", "push"] }, call(`aq.push(["setUser", user.email])`).args);
    expect(r?.callee.path).toEqual(["aq", "setUser"]);
    expect(words(r?.args ?? [])).toEqual(["MemberExpression"]);
    expect(readCommand(kb, { module: null, path: ["NS", "q", "push"] }, call(`NS.q.push(["track_forms"])`).args)?.callee.path).toEqual(["NS", "track_forms"]);
  });
  it("reads a command pushed as the push's own arguments", () => {
    const r = readCommand(kb, { module: null, path: ["pq", "push"] }, call(`pq.push("set", { x: 1 })`).args);
    expect(r?.callee.path).toEqual(["pq", "set"]);
    expect(words(r?.args ?? [])).toEqual(["set", "ObjectExpression"]);
  });
  it("leaves other calls as they are", () => {
    expect(readCommand(kb, { module: null, path: ["aq", "push"] }, call(`aq.push("setUser", x)`).args)).toBeNull();
    expect(readCommand(kb, { module: null, path: ["aq", "push"] }, call(`aq.push([name, x])`).args)).toBeNull();
    expect(readCommand(kb, { module: null, path: ["aq", "push"] }, call(`aq.push([, "setUser"])`).args)).toBeNull();
    expect(readCommand(kb, { module: "pkg", path: ["aq", "push"] }, call(`aq.push(["setUser", x])`).args)).toBeNull();
    expect(readCommand(kb, { module: null, path: ["other", "push"] }, call(`other.push(["setUser", x])`).args)).toBeNull();
  });
  const later = vendor([
    { global: ["cq"], args: ["init"], at: 1 },
    { args: ["init"], asMethod: true, exported: { packages: ["cmd-pkg"], path: ["default"] } },
    { args: ["setUser"], asMethod: true, exported: { packages: ["cmd-pkg"], path: ["default"] } },
  ]);
  it("reads a command whose words follow another argument, every argument at its written index", () => {
    const r = readCommand(later, { module: null, path: ["cq"] }, call(`cq(123, "init", { a: 1 })`).args);
    expect(r?.callee.path).toEqual(["cq", "init"]);
    expect(words(r?.args ?? [])).toEqual(["NumericLiteral", "init", "ObjectExpression"]);
    expect(readCommand(later, { module: null, path: ["cq"] }, call(`cq("init", { a: 1 })`).args)).toBeNull();
  });
  it("reads a command of a function a package exports, under any local name, as its export path and words", () => {
    const r = readCommand(later, { module: "cmd-pkg", path: ["default"] }, call(`anyName("init", { a: 1 })`).args);
    expect(r?.callee).toEqual({ module: "cmd-pkg", path: ["default", "init"] });
    expect(words(r?.args ?? [])).toEqual(["ObjectExpression"]);
    expect(readCommand(later, { module: "cmd-pkg", path: ["default"] }, call(`x("setUser", u.email)`).args)?.callee.path).toEqual(["default", "setUser"]);
    expect(mayBeExportedCommand(later, call(`x("setUser", u)`).args)).toBe(true);
    expect(mayBeExportedCommand(later, call(`x("other", u)`).args)).toBe(false);
    expect(readCommand(later, { module: "other-pkg", path: ["default"] }, call(`x("init", {})`).args)).toBeNull();
    expect(readCommand(later, { module: "cmd-pkg", path: ["init"] }, call(`x("init", {})`).args)).toBeNull();
    // No global is named, so a global of that local name is not read.
    expect(readCommand(later, { module: null, path: ["anyName"] }, call(`anyName("init", {})`).args)).toBeNull();
  });
});

describe("the instances a command names", () => {
  const kb = vendor([
    { global: ["tq"], args: ["watch"], asMethod: true, instanceSuffix: { separator: ":", list: ";" } },
    { global: ["NS"], args: ["track_forms"], queue: { path: ["NS", "q"], elements: "array" }, asMethod: true, instanceFirst: true },
  ]);
  it("reads the names after a command word's separator, and none without one", () => {
    const r = readCommand(kb, { module: null, path: ["tq"] }, call(`tq("watch:a;b", { x: 1 })`).args);
    expect(r?.callee.path).toEqual(["tq", "watch"]);
    expect(r?.instances).toEqual(["a", "b"]);
    expect(words(r?.args ?? [])).toEqual(["ObjectExpression"]);
    expect(readCommand(kb, { module: null, path: ["tq"] }, call(`tq("watch")`).args)?.instances).toBeUndefined();
    expect(readCommand(kb, { module: null, path: ["tq"] }, call(`tq("watched:a")`).args)).toBeNull();
  });
  it("reads a leading instance name in a queued array; one in a variable is unsettled", () => {
    const r = readCommand(kb, { module: null, path: ["NS", "q", "push"] }, call(`NS.q.push(["key1", "track_forms", el])`).args);
    expect(r?.callee.path).toEqual(["NS", "track_forms"]);
    expect(r?.instances).toEqual(["key1"]);
    expect(words(r?.args ?? [])).toEqual(["Identifier"]);
    expect(readCommand(kb, { module: null, path: ["NS", "q", "push"] }, call(`NS.q.push([key, "track_forms"])`).args)?.instances).toBeNull();
    expect(readCommand(kb, { module: null, path: ["NS", "q", "push"] }, call(`NS.q.push(["track_forms"])`).args)?.instances).toBeUndefined();
  });
});

describe("a queued callback's parameter as the vendor's global (KbCommand.callbackGlobal)", () => {
  const kb = vendor([
    { global: ["zq"], args: ["ready"], queue: { path: ["zq"], elements: "array" }, asMethod: true, callbackGlobal: { argIndex: 0, global: ["ZG"] } },
    { global: ["pz"], args: ["ready"], queue: { path: ["pz"], elements: "arguments" }, callbackGlobal: { argIndex: 1, global: ["PG"] } },
    { global: ["zq"], args: ["other"], queue: { path: ["zq"], elements: "array" }, asMethod: true },
  ]);
  const pushed = (text: string): { args: BabelNode[]; fns: BabelNode[] } => {
    const { args } = call(text);
    const fns: BabelNode[] = [];
    const visit = (n: BabelNode): void => {
      if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression") fns.push(n);
      if (n.type === "ArrayExpression") for (const e of n.elements) if (e !== null) visit(e as BabelNode);
    };
    for (const a of args) visit(a);
    return { args, fns };
  };
  it("names the global for the function at the row's argument index, in an array or as the push's own argument", () => {
    const a = pushed(`zq.push(["ready", async (G) => G.v.identify(u.email)])`);
    expect(callbackGlobal(kb, { module: null, path: ["zq", "push"] }, a.args, a.fns[0] as BabelNode)).toBe("ZG");
    const b = pushed(`pz.push("ready", function (g) { g.go(); })`);
    expect(callbackGlobal(kb, { module: null, path: ["pz", "push"] }, b.args, b.fns[0] as BabelNode)).toBe("PG");
  });
  it("names none for a function at another index, under another command or queue, or with no callback row", () => {
    const a = pushed(`zq.push(["ready", 1, (G) => G.x()])`);
    expect(callbackGlobal(kb, { module: null, path: ["zq", "push"] }, a.args, a.fns[0] as BabelNode)).toBeNull();
    const b = pushed(`zq.push(["other", (G) => G.x()])`);
    expect(callbackGlobal(kb, { module: null, path: ["zq", "push"] }, b.args, b.fns[0] as BabelNode)).toBeNull();
    const c = pushed(`jobs.push(["ready", (G) => G.x()])`);
    expect(callbackGlobal(kb, { module: null, path: ["jobs", "push"] }, c.args, c.fns[0] as BabelNode)).toBeNull();
    const d = pushed(`zq.push([name, (G) => G.x()])`);
    expect(callbackGlobal(kb, { module: null, path: ["zq", "push"] }, d.args, d.fns[0] as BabelNode)).toBeNull();
  });
});
