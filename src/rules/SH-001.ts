// SH-001: Vendor project key falls back to a literal value (concern key.embedded).
//
// Reports a key-shaped literal (a knowledge-base key pattern, FileFacts.keyStrings) written as the
// fallback of a value read at run time: `X || "<key>"` (an empty value falls back too) or
// `X ?? "<key>"` for any X not written in place (an environment read, or a helper that reads one: the
// literal is the fallback either way), or a destructuring default from the environment; and
// (U2-ZODDEFAULT) the `.default("<key>")` of a field in a schema parsed from the environment and the
// default argument of an environment helper (`getEnv("KEY", "<key>")`), at "code" only when the parse
// from the environment or the helper's read of it is visible, else "unresolved"
// (src/facts/env-default.ts). The key is public by design, so the finding never speaks of a leak: it
// says where the data of a build or an install that does not set the variable goes. That a
// self-hosted install sends to this key's project is said only when the configuration declares a
// self-hosted distribution (a fact about the product), and the finding is then a warning; otherwise
// it is a note. A key that is not public by design, or a key that carries a secret part, is SH-003's
// (reported there, not here). Keys in deployment files are SH-002's. A key carried in a URL whose
// issued part does not have the shape the knowledge base verifies, or an obvious filler, is a
// placeholder and gives nothing; one whose shape it does not verify, or of which only the start is
// written, is reported at "unresolved" (issuedPartState, applied to code too). A key fact belongs to its file (buildFindings keeps its certainty without an init); the hit
// is tied to the init whose key or config holds the literal when there is exactly one.
//
// The helpers below are shared by SH-002 and SH-003.

import { envObject, envRead, keyName, unwrap } from "../facts/ast.ts";
import { fallbackPosition } from "../facts/facts.ts";
import type { Certainty, KeyStringFact, Rule, RuleHit, RuleInput, SourceLocation } from "../types.ts";
import { at, distributionFact, initOfLiteral, isDeployFile, issuedPartInference, issuedPartState, keyFacts, keyHit, literalNode, secretReason, selfHosted, selfHostedSeverity } from "./core.ts";
import type { Node as BabelNode } from "@babel/types";

/** How a fallback's left side is named for people: `process.env.X` as X, a call as `name(...)`. */
function operandText(node: BabelNode): string | null {
  const n = unwrap(node);
  if (n.type === "Identifier") return n.name;
  if (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
    const object = operandText(n.object as BabelNode);
    const key = keyName(n.property as BabelNode, n.computed);
    return object === null || key === null ? null : `${object}.${key}`;
  }
  if (n.type === "CallExpression" || n.type === "OptionalCallExpression") {
    const callee = operandText(n.callee as BabelNode);
    return callee === null ? null : `${callee}(...)`;
  }
  if (n.type === "AwaitExpression" && n.argument) {
    const inner = operandText(n.argument as BabelNode);
    return inner === null ? null : `await ${inner}`;
  }
  return null;
}

/**
 * What a fallback literal stands in for: the environment variable (`name`), or for another left side
 * of `||` / `??` its text (`operand`); whether an empty value falls back too; and whether the literal
 * sits under a condition inside the fallback (`conditional`: an arm of `?:` or `&&`). `at`: a use of
 * a const holding the literal (KeyStringFact.fallbackUses), read in place of the literal.
 */
function fallbackOf(input: Pick<RuleInput, "facts">, k: KeyStringFact, at?: SourceLocation): { name: string | null; operand: string | null; emptyFallsBack: boolean; conditional: boolean } {
  const hit = literalNode(input, at ?? k.location, at !== undefined);
  if (hit === null) return { name: k.defaultOf?.name ?? null, operand: null, emptyFallsBack: false, conditional: false };
  const { ancestors } = hit;
  let i = ancestors.length - 1;
  // Skip wrappers such as `"x" as string` (the parent that is not the literal's own expression).
  while (i >= 0 && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)Expression|ParenthesizedExpression)$/.test((ancestors[i] as BabelNode).type)) i--;
  // A schema field's default or an environment helper's default argument (U2-ZODDEFAULT): only
  // an unset value falls back. A helper with no variable name written is named by its call.
  if (k.defaultOf !== undefined && at === undefined) {
    const parent = ancestors[i];
    const d = k.defaultOf;
    const call = parent?.type === "CallExpression" || parent?.type === "OptionalCallExpression" ? (parent.callee as BabelNode) : null;
    const operand = d.name !== null ? null : d.kind === "helper" && call !== null ? (operandText(call) === null ? null : `${operandText(call)}(...)`) : "the schema field";
    return { name: d.name, operand: d.name === null ? (operand ?? "the helper's value") : null, emptyFallsBack: false, conditional: false };
  }
  const pos = fallbackPosition(hit.node, ancestors);
  const parent = pos?.parent;
  const conditional = pos?.conditional ?? false;
  if (parent?.type === "LogicalExpression") {
    const name = envRead(parent.left as BabelNode)?.name ?? null;
    // A left side with no short name is still a value read at run time, never an environment variable.
    const operand = name === null ? (operandText(parent.left as BabelNode) ?? `the expression before "${parent.operator}"`) : null;
    return { name, operand, emptyFallsBack: parent.operator === "||", conditional };
  }
  if (parent?.type === "AssignmentPattern" && pos !== null) {
    const prop = ancestors[pos.index - 1];
    const decl = ancestors[pos.index - 3];
    const name = prop?.type === "ObjectProperty" ? keyName(prop.key as BabelNode, prop.computed) : null;
    const fromEnv = decl?.type === "VariableDeclarator" && decl.init != null && envObject(decl.init as BabelNode) !== null;
    return { name: fromEnv ? name : null, operand: null, emptyFallsBack: false, conditional };
  }
  return { name: null, operand: null, emptyFallsBack: false, conditional: false };
}

export const SH_001: Rule = {
  id: "SH-001",
  title: "Vendor project key falls back to a literal value",
  checkTitle: "Vendor project key may fall back to a literal value",
  concern: "key.embedded",
  severity: "note",
  experimental: false,
  looksAt: "Vendor keys written as the fallback of an environment variable or of another value read at run time (`process.env.X || \"<key>\"`, `readEnv(\"X\") ?? \"<key>\"`, a destructuring default, the default of a field in a schema parsed from the environment, or the default argument of an environment helper), and whether the configuration declares a self-hosted distribution.",
  why: "The key is public by design, so this is not a leak; but a build or an install that does not set the variable (with ||, also one that sets it empty) sends its data to the project this key belongs to, which for a self-hosted distribution is the developer's own project.",
  remediation: "Remove the literal fallback and read the key only from the environment (leave the SDK uninitialised when the variable is empty or unset), so that a build without the variable sends nothing.",
  sends: "Uses the literal key when the variable is not set, so the data goes to that key's {vendor} project",
  evaluate(input) {
    const out: RuleHit[] = [];
    const severity = selfHostedSeverity(input);
    const declared = selfHosted(input);
    const dist = distributionFact(input);
    for (const k of keyFacts(input)) {
      // The literal itself as the fallback, then each use of a const holding it as one.
      const uses: (SourceLocation | undefined)[] = [...(k.isEnvFallback ? [undefined] : []), ...(k.fallbackUses ?? [])];
      if (uses.length === 0 || isDeployFile(k.location.file) || secretReason(input, k) !== null) continue;
      // A key carried in a URL whose issued part does not have the vendor's shape is a placeholder.
      const issued = issuedPartState(input, k);
      if (issued === "placeholder") continue;
      for (const use of uses) {
        const fb = fallbackOf(input, k, use);
        // An environment variable "is not set"; another value read at run time "gives no value".
        const env = fb.name !== null || fb.operand === null;
        const variable = fb.name ?? fb.operand ?? "an environment variable";
        const unset = env ? (fb.emptyFallsBack ? "is not set or is empty" : "is not set") : fb.emptyFallsBack ? "gives no value or an empty one" : "gives no value";
        const when = fb.conditional ? `${unset} and the condition it is written under holds` : unset;
        const through = use === undefined ? "" : `, held in a constant written as the fallback at ${at(use)},`;
        const facts = [`The ${k.keyName} written at ${at(k.location)}${through} is used when ${variable} ${when}`];
        if (dist !== null) facts.unshift(dist);
        const init = initOfLiteral(input, k.location);
        const host = init?.destination.host ?? null;
        const inferences: { text: string; certainty: Certainty }[] =
          declared === null
            ? []
            : [{ text: `A self-hosted install ${env ? `that does not set ${variable}` : `where ${variable} gives no value`} sends its data to the project this key belongs to${host === null ? "" : ` (through ${host})`}`, certainty: "code" as const }];
        const lower = issuedPartInference(issued);
        if (lower !== null) inferences.push({ text: lower, certainty: "unresolved" as const });
        // The environment is not visibly what the schema is parsed from, or what the helper reads.
        const unseen = k.defaultOf !== undefined && !k.defaultOf.envShown;
        if (unseen) inferences.push({ text: k.defaultOf?.kind === "schema" ? "Whether this schema is parsed from the environment is not visible in the files read" : "Whether this helper reads the environment is not visible in the files read", certainty: "unresolved" as const });
        const hit = { ...keyHit(SH_001, input, k, severity, { facts, inferences }), ...(use === undefined ? {} : { location: use }) };
        out.push(lower !== null || unseen ? { ...hit, certainty: "unresolved" } : hit);
      }
    }
    return out;
  },
};
