"use client";
import { assistants } from "../lib/assist/registry";

export function Panel() {
  const note = assistants.find((a) => a.kind === "note");
  return <button onClick={() => note?.draft("hello")}>Draft</button>;
}
