// Small views of an ExtractResult for the extract tests.

import { extractMarkup, type MarkupScriptBlock } from "../../src/extract/extract.ts";
import type { ExtractResult, FileKind } from "../../src/types.ts";

export type MarkupResult = Omit<ExtractResult, "scripts"> & { scripts: MarkupScriptBlock[] };

export function extract(file: string, kind: FileKind, text: string): MarkupResult {
  return extractMarkup(file, kind, text) as MarkupResult;
}

/** "<origin> <lang> <line>:<col0> <code>" per block. */
export function blocks(r: MarkupResult): string[] {
  return r.scripts.map((b) => `${b.origin} ${b.lang} ${b.startLine}:${b.startColumn0} ${b.code.trim()}`);
}

/** The code at a block's first character, checked against the original text. */
export function startsWhereItSays(text: string, r: MarkupResult): boolean {
  const lines = text.split(/\r\n|\r|\n/);
  return r.scripts.every((b) => {
    const line = lines[b.startLine - 1] ?? "";
    const firstLine = b.code.split(/\r\n|\r|\n/)[0] ?? "";
    return line.slice(b.startColumn0, b.startColumn0 + firstLine.length) === firstLine;
  });
}

export function attrs(r: MarkupResult, tag: string): Record<string, string | null>[] {
  return r.elements.filter((e) => e.tag === tag).map((e) => Object.fromEntries(e.attributes.map((a) => [a.name, a.value])));
}
