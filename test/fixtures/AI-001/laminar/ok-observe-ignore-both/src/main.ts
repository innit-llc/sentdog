import { observe } from "@lmnr-ai/lmnr";

export const summarize = (text: string) => observe({ name: "summarize", ignoreInput: true, ignoreOutput: true }, async () => text.slice(0, 80));
