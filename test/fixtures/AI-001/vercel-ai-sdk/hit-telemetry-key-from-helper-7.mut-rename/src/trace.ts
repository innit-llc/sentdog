export function spanOptions(topic: string) {
  const withText = process.env.TRACE_CONTENT === "1";
  return { isEnabled: true, recordInputs: withText, recordOutputs: withText, functionId: `draft:${topic}` };
}
