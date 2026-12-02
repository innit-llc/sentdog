import { track as traced } from "opik";

export const condense = traced({ name: "condense" }, async (input: string) => input.slice(0, 60)); // expect: AI-001 unresolved
