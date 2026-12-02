import { observe } from "@langfuse/tracing";

export const answer = observe(async (question) => question.trim(), { name: "answer", captureInput: false, captureOutput: false });
