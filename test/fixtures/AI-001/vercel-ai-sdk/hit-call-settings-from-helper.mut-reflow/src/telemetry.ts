export function telemetryFor(functionId: string) {
  const enabled = process.env.LLM_TRACING === "on";
  if (!enabled) return undefined;
  return { isEnabled: true, functionId };
}
