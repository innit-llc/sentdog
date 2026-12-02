// Test helpers for the fact stages: build FileFacts for a synthetic tree without the walk's stages.
// Parsing uses @babel/parser directly with the parser's plugin sets, and markup files
// get a minimal <script> extractor. Both are test scaffolding only; the product uses src/parse and
// src/extract.

import { scriptRunsAtLoad } from "../../src/extract/extract.ts";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { parse, type ParserPlugin } from "@babel/parser";
import { collectFacts } from "../../src/facts/facts.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { createResolver, StaticResolver } from "../../src/resolve/resolve.ts";
import type { ElementFact, FileFacts, KnowledgeBase, ParseOutcome, RelPath, ScriptBlock, ScriptLang, SourceLoader, TargetFs } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const SCRIPT_EXT: Record<string, ScriptLang> = { ".js": "jsx", ".jsx": "jsx", ".mjs": "jsx", ".cjs": "jsx", ".ts": "ts", ".mts": "ts", ".cts": "ts", ".tsx": "tsx" };
const MARKUP_EXT = new Set([".html", ".htm", ".vue", ".svelte", ".astro"]);

function plugins(lang: ScriptLang): ParserPlugin[] {
  if (lang === "ts") return ["typescript", "decorators-legacy"];
  if (lang === "tsx") return ["jsx", "typescript", "decorators-legacy"];
  return ["jsx"];
}

function lineColAt(text: string, index: number): { line: number; column0: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) {
    line++;
    last = i;
  }
  return { line, column0: index - last - 1 };
}

export function parseBlockForTest(block: ScriptBlock): Extract<ParseOutcome, { ok: true }> {
  const ast = parse(block.code, {
    sourceType: "unambiguous",
    plugins: plugins(block.lang),
    startLine: block.startLine,
    startColumn: block.startColumn0,
    startIndex: 0,
    errorRecovery: false,
  });
  return { ok: true, block, ast, dialect: block.lang === "ts" ? "babel-ts" : block.lang === "tsx" ? "babel-tsx" : "babel-jsx" };
}

/** Minimal markup extraction for tests: <script> blocks and their attributes. */
export function extractForTest(file: RelPath, text: string): { blocks: ScriptBlock[]; elements: ElementFact[] } {
  const blocks: ScriptBlock[] = [];
  const elements: ElementFact[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
  for (const m of text.matchAll(re)) {
    const attrText = m[1] ?? "";
    const body = m[2] ?? "";
    const start = m.index ?? 0;
    const startPos = lineColAt(text, start);
    const endPos = lineColAt(text, start + m[0].length);
    const attributes: ElementFact["attributes"] = [];
    for (const a of attrText.matchAll(/([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
      const at = lineColAt(text, start + 7 + (a.index ?? 0));
      attributes.push({
        name: a[1] as string,
        value: a[2] ?? a[3] ?? null,
        location: { file, startLine: at.line, startColumn: at.column0 + 1, endLine: at.line, endColumn: at.column0 + 1 + a[0].length },
      });
    }
    const src = attributes.find((a) => a.name === "src")?.value ?? null;
    elements.push({
      tag: "script",
      attributes,
      location: { file, startLine: startPos.line, startColumn: startPos.column0 + 1, endLine: endPos.line, endColumn: endPos.column0 + 1 },
      scriptSrc: src,
      source: "markup",
    });
    if (src === null && body.trim() !== "") {
      const codeStart = start + m[0].indexOf(">") + 1;
      const pos = lineColAt(text, codeStart);
      const lang = /lang=["']?tsx/.test(attrText) ? "tsx" : /lang=["']?ts/.test(attrText) ? "ts" : "jsx";
      // As the real extractor does : a script the browser does not run at load.
      const type = attributes.find((a) => a.name === "type")?.value ?? null;
      const runs = scriptRunsAtLoad(type, attributes.some((a) => a.name === "nomodule"));
      const location = { file, startLine: startPos.line, startColumn: startPos.column0 + 1, endLine: startPos.line, endColumn: startPos.column0 + 1 + m[0].indexOf(">") + 1 };
      blocks.push({ file, lang, code: body, startLine: pos.line, startColumn0: pos.column0, origin: "script-tag", ...(runs ? {} : { enclosing: [{ kind: "script-type" as const, text: `<script${attrText}>`, location }] }) });
    }
  }
  return { blocks, elements };
}

export function factsForText(file: RelPath, text: string, kb: KnowledgeBase): FileFacts | null {
  const ext = path.posix.extname(file);
  const lang = SCRIPT_EXT[ext];
  if (lang) {
    const block: ScriptBlock = { file, lang, code: text, startLine: 1, startColumn0: 0, origin: "whole-file" };
    return collectFacts(file, [parseBlockForTest(block)], [], kb);
  }
  if (MARKUP_EXT.has(ext)) {
    const { blocks, elements } = extractForTest(file, text);
    return collectFacts(file, blocks.map(parseBlockForTest), elements, kb);
  }
  return null;
}

export function createTestLoader(fs: TargetFs, kb: KnowledgeBase): SourceLoader & { loaded: RelPath[] } {
  const cache = new Map<RelPath, FileFacts | null>();
  const loaded: RelPath[] = [];
  return {
    loaded,
    facts(p: RelPath): FileFacts | null {
      if (cache.has(p)) return cache.get(p) ?? null;
      cache.set(p, null);
      const text = fs.readText(p);
      if (text === null) return null;
      loaded.push(p);
      const f = factsForText(p, text, kb);
      cache.set(p, f);
      return f;
    },
  };
}

export function listFiles(root: string, rel = ""): RelPath[] {
  const out: RelPath[] = [];
  for (const name of readdirSync(path.join(root, rel)).sort()) {
    const r = rel === "" ? name : `${rel}/${name}`;
    if (statSync(path.join(root, r)).isDirectory()) out.push(...listFiles(root, r));
    else out.push(r);
  }
  return out;
}

export interface TestProject {
  root: string;
  fs: TargetFs;
  loader: SourceLoader & { loaded: RelPath[] };
  resolver: StaticResolver;
  facts(p: RelPath): FileFacts;
  allFacts(): FileFacts[];
}

export function projectAt(root: string, kb: KnowledgeBase): TestProject {
  const fs = createTargetFs(root);
  const loader = createTestLoader(fs, kb);
  const resolver = createResolver(fs, loader) as StaticResolver;
  return {
    root,
    fs,
    loader,
    resolver,
    facts(p: RelPath): FileFacts {
      const f = loader.facts(p);
      if (f === null) throw new Error(`no facts for ${p}`);
      return f;
    },
    allFacts(): FileFacts[] {
      return listFiles(root)
        .map((p) => loader.facts(p))
        .filter((f): f is FileFacts => f !== null);
    },
  };
}

export function project(spec: TreeSpec, kb: KnowledgeBase): TestProject {
  const root = tempDir("m0b");
  writeTree(root, spec);
  return projectAt(root, kb);
}
