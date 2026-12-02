// The name lists and how a name is matched (exact -> code, looser -> heuristic, exclusions never).

import { describe, expect, it } from "vitest";
import { parse } from "@babel/parser";
import { EMAIL_NAMES, SECRET_NAMES, expressionPath, isForAwaitVariable, matchName, matchRequestPath, nodePath, normaliseName, valuePath } from "../../src/rules/names.ts";
import type { ResolvedValue } from "../../src/types.ts";

const at = { at: { file: "a.ts", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 }, via: [] };

describe("name matching", () => {
  it("normalises by lower case and dropping _ and - (and a leading $)", () => {
    expect(normaliseName("User_Email")).toBe("useremail");
    expect(normaliseName("access-token")).toBe("accesstoken");
    expect(normaliseName("$email")).toBe("email");
  });

  it("every listed name matches exactly, written in any of the usual forms", () => {
    for (const n of ["email", "emailAddress", "email_address", "userEmail", "USER_EMAIL"]) expect([n, matchName(n, EMAIL_NAMES)]).toEqual([n, "exact"]);
    for (const n of ["password", "passwd", "secret", "token", "accessToken", "refresh_token", "apiKey", "api-key", "Authorization", "cookie", "Set-Cookie"]) expect([n, matchName(n, SECRET_NAMES)]).toEqual([n, "exact"]);
  });

  it("plural and count forms never match", () => {
    for (const n of ["tokens", "total_tokens", "max_tokens", "tokenCount", "maxTokens", "prompt_tokens", "cookies", "emails", "emailCount"]) {
      expect([n, matchName(n, [...SECRET_NAMES, ...EMAIL_NAMES])]).toEqual([n, null]);
    }
  });

  it("a listed name that holds a count word is that name, not a count (phone_number)", () => {
    const traits = ["phone", "phonenumber"];
    for (const n of ["phone_number", "phoneNumber", "PHONE-NUMBER"]) expect([n, matchName(n, traits)]).toEqual([n, "exact"]);
    expect(matchName("user_phone_number", traits)).toBe("heuristic");
    for (const n of ["phone_numbers", "phone_number_count", "max_phone_number"]) expect([n, matchName(n, traits)]).toEqual([n, null]);
  });

  it("a looser hit is heuristic, and so is a name with a leading $", () => {
    expect(matchName("csrfToken", SECRET_NAMES)).toBe("heuristic");
    expect(matchName("contactEmail", EMAIL_NAMES)).toBe("heuristic");
    expect(matchName("$email", EMAIL_NAMES)).toBe("heuristic");
    expect(matchName("$token", SECRET_NAMES)).toBe("heuristic");
    expect(matchName("session", SECRET_NAMES)).toBeNull();
    expect(matchName("sid", SECRET_NAMES)).toBeNull();
    expect(matchName("key", SECRET_NAMES)).toBeNull();
  });

  it("ER-002: req/request then body/headers/cookies", () => {
    expect(matchRequestPath(["req", "body"])).toBe("exact");
    expect(matchRequestPath(["ctx", "request", "headers"])).toBe("exact");
    expect(matchRequestPath(["request", "cookies"])).toBe("exact");
    expect(matchRequestPath(["incomingRequest", "body"])).toBe("heuristic");
    expect(matchRequestPath(["res", "body"])).toBeNull();
    expect(matchRequestPath(["body"])).toBeNull();
  });

  it("the last name of an expression; a call's result has none", () => {
    expect(expressionPath("user.email")).toEqual(["user", "email"]);
    expect(expressionPath("req?.body")).toEqual(["req", "body"]);
    expect(expressionPath('user["email"]')).toEqual(["user", "email"]);
    expect(expressionPath("sha256(user.email)")).toBeNull();
    expect(expressionPath("a + b")).toBeNull();
    const call: ResolvedValue = { kind: "call", callee: { module: null, path: ["sha256"] }, isNew: false, args: [], origin: at };
    expect(valuePath(call)).toBeNull();
    expect(valuePath({ kind: "unknown", reason: "unresolved-identifier", text: "session.user.email", origin: at })).toEqual(["session", "user", "email"]);
    const ast = parse("track(req.body.user)", { sourceType: "module" });
    const stmt = ast.program.body[0] as unknown as { expression: { arguments: Parameters<typeof nodePath>[0][] } };
    expect(nodePath(stmt.expression.arguments[0] as Parameters<typeof nodePath>[0])).toEqual(["req", "body", "user"]);
  });

  it("the variable of a for await loop (a stream chunk) is recognised, inside the loop only", () => {
    const code = "async function f(s) {\n  for await (const token of s) {\n    log({ token });\n  }\n  log({ token });\n}\n";
    const ast = parse(code, { sourceType: "module" });
    expect(isForAwaitVariable(ast, "token", { file: "a.ts", startLine: 3, startColumn: 11, endLine: 3, endColumn: 16 })).toBe(true);
    expect(isForAwaitVariable(ast, "token", { file: "a.ts", startLine: 5, startColumn: 9, endLine: 5, endColumn: 14 })).toBe(false);
    expect(isForAwaitVariable(ast, "chunk", { file: "a.ts", startLine: 3, startColumn: 11, endLine: 3, endColumn: 16 })).toBe(false);
  });
});
