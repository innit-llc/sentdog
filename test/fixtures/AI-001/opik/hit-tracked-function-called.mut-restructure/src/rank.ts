import { track } from "opik";

export const rank = track({ name: "rank" }, async (items: string[]) => [...items].sort()); // expect: AI-001 unresolved
