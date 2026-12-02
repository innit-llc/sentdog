import * as obs from "@traceloop/node-server-sdk";

obs.initialize({ appName: "helper", traceContent: false });

export async function reply(input) {
  return obs.withWorkflow({ name: "reply", traceContent: true }, async () => input.trim()); // expect: AI-001 unresolved
}
