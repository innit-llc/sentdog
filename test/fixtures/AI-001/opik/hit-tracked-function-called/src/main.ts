import { track } from "opik";

const rank = track({ name: "rank" }, async (items: string[]) => [...items].sort()); // expect: AI-001 unresolved

export async function top(items: string[]) {
  const ranked = await rank(items);
  return ranked[0];
}
