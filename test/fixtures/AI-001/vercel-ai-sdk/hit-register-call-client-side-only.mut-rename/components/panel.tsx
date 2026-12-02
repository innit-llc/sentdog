"use client";
import { assistantsByKind } from "../lib/assist/registry";

export function Panel() {
  return <button onClick={() => assistantsByKind.note.draft("hello")}>Draft</button>;
}
