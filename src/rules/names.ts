// The name lists of the rules that match by name: ID-001, ER-002, ER-003 and OW-001 share this module.
//
// How a name is matched: take the last name of the expression (an identifier, or the last name of a
// member chain), lower-case it and remove "_" and "-"; an exact hit on a list is "code"; a looser
// hit is "heuristic" (shown only with --experimental). Never matched at all: plural and count forms
// (`total_tokens`, `max_tokens`, `tokenCount`), the result of a function call (`sha256(user.email)`),
// and the variable of a `for await ... of` loop or a property whose value is that variable (a chunk of
// a stream, such as an LLM's output token). A vendor SDK's own substring filter (`key`, `sid`,
// `session`) is not used.
//
// Email-like names (ID-001 and ID-002 only): a name not on the email
// list whose last word is "email" or "mail", or whose last two words are "email address"
// (`newEmail`, `viewer_email`, `signupEmailAddress`), looks like an email address by its name: such a
// hit is "unresolved" (shown to check, never failing CI), not "heuristic" (hidden by default). Not a
// name whose first word asks a yes/no question (`hasEmail`, `isEmail`): that is a flag, not the
// address. Every other looser hit stays "heuristic" (`emailVerified`, `emailDomain`).
//
// The leading "$" (a specification choice): a name written with a leading "$" (`$email` in a profile
// `$set`, `$token` in a profile API) is compared after the "$" is removed, and a hit is at most
// "heuristic". Decision of the rule core: the "$" marks a property the vendor reserves, and what
// value it carries is that vendor's convention, not something the name alone proves (`$token` can be
// a vendor's public project token), so no "$" name can fail CI here. ID-002 also reads the knowledge
// base's reserved profile fields (`$email` where the vendor documents it for the user's email
// address) as exact; that list, not this module, decides those names.

import { parseExpression } from "@babel/parser";
import type { Node as BabelNode, File as BabelFile } from "@babel/types";
import { walk } from "../facts/ast.ts";
import type { ResolvedValue, SourceLocation } from "../types.ts";

export type NameMatch = "exact" | "heuristic";

/** The name lists, normalised (lower case, no "_" or "-"). */
export const EMAIL_NAMES: readonly string[] = ["email", "emailaddress", "useremail"];
export const SECRET_NAMES: readonly string[] = ["password", "passwd", "secret", "token", "accesstoken", "refreshtoken", "apikey", "authorization", "cookie", "setcookie"];
/** ER-002: the name before the last must be one of these, and the last one of REQUEST_PARTS. */
export const REQUEST_OBJECTS: readonly string[] = ["req", "request"];
export const REQUEST_PARTS: readonly string[] = ["body", "headers", "cookies"];

/** Words that make a name a count or a measure of the thing, not the thing (`tokenCount`, `max_tokens`). */
const COUNT_WORDS: ReadonlySet<string> = new Set(["count", "counts", "total", "max", "min", "num", "number", "length", "size", "limit", "used", "usage", "remaining", "estimate", "per"]);

/** Lower case with "_", "-" and a leading "$" removed. */
export function normaliseName(name: string): string {
  return name.replace(/^\$/, "").toLowerCase().replace(/[_-]/g, "");
}

/** The words of a name as written: cut at "_", "-", "$", digits and lower-to-upper case changes. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_\-$0-9]+/)
    .filter((w) => w !== "")
    .map((w) => w.toLowerCase());
}

/**
 * How a single name matches a list: exact after normalising, else "heuristic" when one of its words
 * or its normalised form contains a list entry, else null. Plural and count forms never match.
 */
export function matchName(name: string, list: readonly string[]): NameMatch | null {
  const norm = normaliseName(name);
  if (norm === "") return null;
  const words = nameWords(name);
  // Plural and count forms: `tokens`, `total_tokens`, `tokenCount`, `max_tokens`. A count word that is
  // part of a listed name the name holds is that name's own word (`phone_number`, `user_phone_number`).
  if (words.some((w) => COUNT_WORDS.has(w) && !list.some((l) => l.includes(w) && norm.includes(l)))) return null;
  if (list.some((l) => norm === `${l}s` || norm.endsWith(`${l}s`))) return null;
  if (list.includes(norm)) return name.startsWith("$") ? "heuristic" : "exact";
  return list.some((l) => norm.includes(l)) ? "heuristic" : null;
}

/** First words that make a name a yes/no flag about the thing (`hasEmail`, `isEmailAddress`), not the thing. */
const FLAG_WORDS: ReadonlySet<string> = new Set(["has", "have", "is", "are", "was", "were", "should", "can", "did", "does", "will", "needs", "need", "show", "no", "not", "with", "without"]);

/**
 * Whether a name ends as an email address is named (`newEmail`, `viewer_mail`, `signupEmailAddress`):
 * its last word is "email" or "mail", or its last two words are "email address". Never a name written
 * with a leading "$" (a vendor's reserved property), a flag (`hasEmail`) or a plural or count form.
 */
export function endsAsEmailName(name: string): boolean {
  if (name.startsWith("$")) return false;
  const words = nameWords(name);
  const last = words[words.length - 1];
  if (last === undefined || FLAG_WORDS.has(words[0] as string) || words.some((w) => COUNT_WORDS.has(w))) return false;
  return last === "email" || last === "mail" || (last === "address" && words[words.length - 2] === "email");
}

/**
 * ID-001 and ID-002: how a name matches the email list. "exact" (code) and "heuristic" as matchName
 * gives them; "ends-as-email" for a name that is not exact but ends as an email address is named
 * (endsAsEmailName), reported at "unresolved".
 */
export function matchEmailName(name: string): NameMatch | "ends-as-email" | null {
  const m = matchName(name, EMAIL_NAMES);
  if (m === "exact") return m;
  if (endsAsEmailName(name)) return "ends-as-email";
  return m;
}

/** ER-002: `req.body`, `request.headers`, `ctx.request.cookies` (exact); `incomingRequest.body` (heuristic). */
export function matchRequestPath(path: readonly string[]): NameMatch | null {
  if (path.length < 2) return null;
  const last = normaliseName(path[path.length - 1] as string);
  const before = normaliseName(path[path.length - 2] as string);
  if (!REQUEST_PARTS.includes(last)) return null;
  if (REQUEST_OBJECTS.includes(before)) return path.some((p) => p.startsWith("$")) ? "heuristic" : "exact";
  return before.includes("req") ? "heuristic" : null;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Longest text read through the parser for its TypeScript wrappers (a value's own text is short). */
const WRAPPED_TEXT_MAX = 300;

/**
 * The names of a plain expression written as text (`user.email`, `req?.body`, `a["b"]`, `this.x`),
 * root first; null for anything else (a call such as `sha256(user.email)`, an operator, a literal).
 * TypeScript's `as`, `satisfies` and `!` and parentheses are looked through, as `nodePath` does:
 * `(session.user as User).email` and `user!.email` name `email`.
 */
export function expressionPath(text: string): string[] | null {
  const t = text.trim();
  if (t === "") return null;
  if (/[()+*/%=<>!&|^~?:,`'"\s]/.test(t.replace(/\?\./g, ".").replace(/\[\s*(["'])([^"']*)\1\s*\]/g, ".$2"))) return wrappedPath(t);
  const parts = t.replace(/\?\./g, ".").replace(/\[\s*(["'])([^"']*)\1\s*\]/g, ".$2").split(".");
  if (parts.some((p) => !IDENT.test(p))) return null;
  return parts;
}

/** The names of an expression text that holds a TypeScript wrapper or parentheses, through the parser; null otherwise. */
function wrappedPath(t: string): string[] | null {
  if (t.length > WRAPPED_TEXT_MAX || !/[()!]|\bas\b|\bsatisfies\b/.test(t)) return null;
  let node: BabelNode;
  try {
    node = parseExpression(t, { plugins: ["typescript"], createParenthesizedExpressions: true }) as BabelNode;
  } catch {
    return null;
  }
  return nodePath(node);
}

/** The names of an expression node, root first, or null (calls, operators, computed keys that are not strings). */
export function nodePath(node: BabelNode): string[] | null {
  const n = node as { type: string; name?: string; object?: BabelNode; property?: BabelNode; computed?: boolean; value?: unknown; expression?: BabelNode };
  switch (n.type) {
    case "Identifier":
      return [n.name as string];
    case "ThisExpression":
      return ["this"];
    case "TSNonNullExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "ParenthesizedExpression":
      return n.expression === undefined ? null : nodePath(n.expression);
    case "MemberExpression":
    case "OptionalMemberExpression": {
      const head = n.object === undefined ? null : nodePath(n.object);
      if (head === null || n.property === undefined) return null;
      const p = n.property as { type: string; name?: string; value?: unknown };
      if (!n.computed && p.type === "Identifier") return [...head, p.name as string];
      if (n.computed && p.type === "StringLiteral" && typeof p.value === "string") return [...head, p.value];
      return null;
    }
    default:
      return null;
  }
}

/**
 * The names of a resolved value as written: the expression an unknown value was read from, or the
 * reference chain of a value (its use site's text is not kept, so only unknowns and env reads give a
 * name). A call's result (`sha256(user.email)`) gives null: no name list matches it.
 */
export function valuePath(v: ResolvedValue): string[] | null {
  if (v.kind === "call") return null;
  if (v.kind === "unknown") return expressionPath(v.text);
  if (v.kind === "env") return [v.name];
  return null;
}

/**
 * Whether `name` at `at` is the variable of an enclosing `for await (... of ...)` loop in this file
 * (a chunk of a stream, never a secret by its name). Conservative: any loop of that form whose head
 * declares the name and whose body holds `at`.
 */
export function isForAwaitVariable(ast: BabelFile, name: string, at: SourceLocation): boolean {
  let found = false;
  walk(ast.program, (node) => {
    if (found) return false;
    const n = node as { type: string; await?: boolean; left?: BabelNode; body?: BabelNode };
    if (n.type !== "ForOfStatement" || n.await !== true || n.left === undefined || n.body === undefined) return;
    if (!declares(n.left, name)) return;
    const loc = (n.body as { loc?: { start: { line: number; column: number }; end: { line: number; column: number } } }).loc;
    if (loc === undefined) return;
    const startCol = loc.start.column + 1;
    const endCol = loc.end.column + 1;
    const after = at.startLine > loc.start.line || (at.startLine === loc.start.line && at.startColumn >= startCol);
    const before = at.startLine < loc.end.line || (at.startLine === loc.end.line && at.startColumn < endCol);
    if (after && before) found = true;
  });
  return found;
}

function declares(left: BabelNode, name: string): boolean {
  const l = left as { type: string; name?: string; declarations?: { id: BabelNode }[]; properties?: { value?: BabelNode; type: string; argument?: BabelNode }[]; elements?: (BabelNode | null)[] };
  if (l.type === "Identifier") return l.name === name;
  if (l.type === "VariableDeclaration") return (l.declarations ?? []).some((d) => declares(d.id, name));
  if (l.type === "ObjectPattern") return (l.properties ?? []).some((p) => (p.type === "RestElement" ? p.argument !== undefined && declares(p.argument, name) : p.value !== undefined && declares(p.value, name)));
  if (l.type === "ArrayPattern") return (l.elements ?? []).some((e) => e !== null && declares(e, name));
  if (l.type === "AssignmentPattern") return declares((l as unknown as { left: BabelNode }).left, name);
  return false;
}
