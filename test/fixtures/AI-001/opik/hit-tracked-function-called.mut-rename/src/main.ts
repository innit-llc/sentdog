import { track as traced } from "opik";

const order = traced({ name: "order" }, async (rows: string[]) => [...rows].sort()); // expect: AI-001 unresolved

export async function first(rows: string[]) {
  const sorted = await order(rows);
  return sorted[0];
}
