// Stage 4: parse one script block with the bundled @babel/parser 8.
//
// Contract:
// - sourceType "unambiguous"; plugins by language: ts -> typescript + decorators-legacy,
//   tsx -> jsx + typescript + decorators-legacy, js/jsx -> jsx, then on failure jsx + flow.
// - startLine / startColumn come from the block, so the AST is in original-file coordinates.
// - A syntax error loses the block: return { ok: false, notRead } with reason "syntax-error" and the
//   position. Never throws for bad input.
//
// Positions: every node's `loc` (line, 0-based column) is in original-file coordinates, with lines
// ended by LF, CR and CRLF only (relineSeparators: not U+2028 / U+2029). Babel 8 requires a
// `startIndex` whenever `startLine` > 1; it is 0, so `node.start` / `node.end` index into
// `block.code` (slice the block's code to get a node's text).
//
// Choices where the specification is silent:
// - js/jsx also get `decorators-legacy` (MobX- and Lit-style JavaScript); it only widens what parses.
// - `errorRecovery` is on, so a recoverable error (a redeclared name, a misplaced `return`) keeps the
//   tree; plain syntax errors still lose the block. Return, await, new.target and super outside
//   their usual places, undeclared exports and imports anywhere are accepted (code that runs in
//   CommonJS wrappers, event handlers or framework blocks).
// - When both js attempts fail, the error reported is the one furthest into the block (the dialect
//   that read more is the likelier one); a first attempt that only recovered errors is retried with
//   flow and the attempt with fewer recovered errors is kept.
// - A block over MAX_BLOCK_CHARS is not parsed (measured: about 0.3 s and 70 MB of heap per MB of
//   source), and a block nested too deep for the parser's stack is not parsed; both are "too-large".
// - Declaration files (.d.ts, .d.mts, .d.cts) use the typescript plugin's `dts` mode.

import { parse, type ParseError, type ParserOptions, type ParserPlugin } from "@babel/parser";
import type { File as BabelFile } from "@babel/types";
import type { FileNotRead, ParseDialect, ParseOutcome, ScriptBlock } from "../types.ts";

/** Blocks longer than this (UTF-16 code units) are listed as too large instead of parsed. */
export const MAX_BLOCK_CHARS = 4 * 1024 * 1024;

interface Attempt {
  dialect: ParseDialect;
  plugins: ParserPlugin[];
}

const DTS = /\.d\.[mc]?ts$/;

function attemptsFor(block: ScriptBlock): Attempt[] {
  const ts: ParserPlugin = DTS.test(block.file) ? ["typescript", { dts: true }] : "typescript";
  switch (block.lang) {
    case "ts":
      return [{ dialect: "babel-ts", plugins: [ts, "decorators-legacy"] }];
    case "tsx":
      return [{ dialect: "babel-tsx", plugins: ["jsx", ts, "decorators-legacy"] }];
    case "js":
    case "jsx":
      return [
        { dialect: "babel-jsx", plugins: ["jsx", "decorators-legacy"] },
        { dialect: "babel-jsx-flow", plugins: ["jsx", "flow", "decorators-legacy"] },
      ];
  }
}

function options(block: ScriptBlock, plugins: ParserPlugin[]): ParserOptions {
  return {
    sourceType: "unambiguous",
    plugins,
    startLine: block.startLine,
    startColumn: block.startColumn0,
    startIndex: 0,
    errorRecovery: true,
    // No stage reads comments attached to nodes (the walker skips them); not attaching them saves
    // memory and collection time on large trees.
    attachComment: false,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowNewTargetOutsideFunction: true,
    allowSuperOutsideMethod: true,
    allowUndeclaredExports: true,
    allowImportExportEverywhere: true,
  };
}

type Tried = { ok: true; ast: BabelFile; dialect: ParseDialect } | { ok: false; error: unknown };

function tryParse(block: ScriptBlock, attempt: Attempt): Tried {
  try {
    const ast = parse(block.code, options(block, attempt.plugins)) as unknown as BabelFile & { errors?: ParseError[] };
    return { ok: true, ast, dialect: attempt.dialect };
  } catch (error) {
    return { ok: false, error };
  }
}

type Pos = { line: number; column: number; index: number };

/**
 * Babel ends a line at U+2028 and U+2029, as JavaScript does; editors, GitHub and codeql-action end
 * lines only at LF, CR and CRLF, and so does the rest of the tool. In a block holding either, every
 * node's and comment's `loc` is recomputed from its offsets, so the lines after it keep their
 * numbers (a finding's line, its SARIF region and line hash, a suppression comment's line).
 */
function relineSeparators(ast: BabelFile, block: ScriptBlock): void {
  const code = block.code;
  const starts: number[] = [0];
  for (let i = 0; i < code.length; i++) {
    const c = code.charCodeAt(i);
    if (c === 0x0a || (c === 0x0d && code.charCodeAt(i + 1) !== 0x0a)) starts.push(i + 1);
  }
  const at = (offset: number): Pos => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] as number) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: block.startLine + lo, column: (lo === 0 ? block.startColumn0 : 0) + offset - (starts[lo] as number), index: offset };
  };
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) visit(v);
      return;
    }
    const node = value as { type?: unknown; start?: unknown; end?: unknown; loc?: object | null };
    for (const [key, v] of Object.entries(node)) if (key !== "loc") visit(v);
    // A node gets a loc of its own: Babel may share one position between a node and its first child.
    if (typeof node.type === "string" && typeof node.start === "number" && typeof node.end === "number" && node.loc) {
      node.loc = { ...node.loc, start: at(node.start), end: at(node.end) };
    }
  };
  visit(ast);
}

function recovered(t: Tried): number {
  return t.ok ? ((t.ast as BabelFile & { errors?: unknown[] }).errors?.length ?? 0) : Number.POSITIVE_INFINITY;
}

function errorIndex(error: unknown): number {
  const loc = (error as { loc?: { index?: number } } | null)?.loc;
  return typeof loc?.index === "number" ? loc.index : -1;
}

function notRead(block: ScriptBlock, error: unknown): FileNotRead {
  if (error instanceof RangeError) {
    return { file: block.file, reason: "too-large", detail: "nested too deeply to parse", line: block.startLine, column: block.startColumn0 + 1 };
  }
  const loc = (error as { loc?: { line?: number; column?: number } } | null)?.loc;
  if (typeof loc?.line === "number" && typeof loc.column === "number") {
    const column = loc.column + 1;
    return { file: block.file, reason: "syntax-error", detail: `syntax error at ${loc.line}:${column}`, line: loc.line, column };
  }
  return { file: block.file, reason: "syntax-error", detail: "syntax error", line: block.startLine, column: block.startColumn0 + 1 };
}

export function parseBlock(block: ScriptBlock): ParseOutcome {
  if (block.code.length > MAX_BLOCK_CHARS) {
    const mb = (block.code.length / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      block,
      notRead: { file: block.file, reason: "too-large", detail: `${mb} MB of code is over the 4 MB limit`, line: block.startLine, column: block.startColumn0 + 1 },
    };
  }
  const attempts = attemptsFor(block);
  const tried: Tried[] = [];
  for (const attempt of attempts) {
    const t = tryParse(block, attempt);
    tried.push(t);
    if (t.ok && recovered(t) === 0) break;
  }
  let best: Tried | undefined;
  for (const t of tried) if (t.ok && (best === undefined || recovered(t) < recovered(best))) best = t;
  if (best?.ok === true) {
    if (/[\u2028\u2029]/.test(block.code)) relineSeparators(best.ast, block);
    return { ok: true, block, ast: best.ast, dialect: best.dialect };
  }

  let furthest: unknown = undefined;
  let furthestIndex = -2;
  for (const t of tried) {
    if (t.ok) continue;
    const index = errorIndex(t.error);
    if (index > furthestIndex) {
      furthest = t.error;
      furthestIndex = index;
    }
  }
  return { ok: false, block, notRead: notRead(block, furthest) };
}
