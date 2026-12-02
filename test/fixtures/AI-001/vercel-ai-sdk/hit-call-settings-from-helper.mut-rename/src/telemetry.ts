export function tracingOptions(functionId: string) {
  const wanted = process.env.LLM_TRACING === "on";
  if (!wanted) return undefined;
  return { isEnabled: true, functionId };
}
