// The texts the wording and language checks read, by field: every string literal, template text and
// comment of the source, and every knowledge-base string that can reach the output. Knowledge-base
// `evidence` items are quoted vendor text and are not ours; they are read by kb:verify, not here.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import { PACKAGE_ROOT } from "../harness/paths.ts";

/** The legal-conclusion words (violation, illegal, breach and their inflections), never in output, rule text or the public documents. */
export const FORBIDDEN = /\b(?:violat\w*|illegal\w*|breach\w*)\b/i;

export interface Text {
  where: string;
  text: string;
}

function filesUnder(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...filesUnder(p, ext));
    else if (ext.test(e.name)) out.push(p);
  }
  return out.sort();
}

export function sourceTexts(): Text[] {
  const out: Text[] = [];
  for (const file of filesUnder(path.join(PACKAGE_ROOT, "src"), /\.ts$/)) {
    const rel = path.relative(PACKAGE_ROOT, file);
    const ast = parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["typescript"] });
    for (const c of ast.comments ?? []) out.push({ where: `${rel}:${c.loc?.start.line} comment`, text: c.value });
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (node === null || typeof node !== "object") return;
      const n = node as { type?: string; value?: unknown; loc?: { start: { line: number } } };
      if (n.type === "StringLiteral" && typeof n.value === "string") out.push({ where: `${rel}:${n.loc?.start.line}`, text: n.value });
      if (n.type === "TemplateElement") out.push({ where: `${rel}:${n.loc?.start.line}`, text: (n.value as { raw: string }).raw });
      for (const [k, v] of Object.entries(n)) if (k !== "loc" && k !== "leadingComments" && k !== "trailingComments" && k !== "innerComments") visit(v);
    };
    visit(ast.program);
  }
  return out;
}

export function kbTexts(): Text[] {
  const out: Text[] = [];
  const walk = (v: unknown, where: string): void => {
    if (typeof v === "string") out.push({ where, text: v });
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}/${i}`));
    else if (v !== null && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "evidence") walk(x, `${where}/${k}`);
  };
  for (const file of filesUnder(path.join(PACKAGE_ROOT, "kb"), /\.json$/)) {
    if (file.includes(`${path.sep}overlay${path.sep}`)) continue;
    walk(JSON.parse(readFileSync(file, "utf8")), path.relative(PACKAGE_ROOT, file));
  }
  return out;
}
