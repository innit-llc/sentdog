import { track } from "opik";
const rank = track({ name: "rank" }, async (items: string[]) => [...items].sort()); // expect: AI-001 unresolved
export const top = async (items: string[]) => (await rank(items))[0];
