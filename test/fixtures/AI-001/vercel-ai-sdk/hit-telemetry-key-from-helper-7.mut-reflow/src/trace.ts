export function traceSettings(topic: string) {
  const keepContent = process.env.TRACE_CONTENT === "1";
  return { isEnabled: true, recordInputs: keepContent, recordOutputs: keepContent, functionId: `draft:${topic}` };
}
