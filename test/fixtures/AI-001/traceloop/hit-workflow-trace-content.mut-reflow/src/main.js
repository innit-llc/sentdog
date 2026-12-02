import * as traceloop from "@traceloop/node-server-sdk";
traceloop.initialize({ appName: "assistant", traceContent: false });
export async function answer(question) {
  return traceloop.withWorkflow(
    {
      name: "answer",
      traceContent: true, // expect: AI-001 unresolved
    },
    async () => question.trim(),
  );
}
