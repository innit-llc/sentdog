export function tracingRolledOut(): boolean {
  return process.env.TRACING_ROLLOUT === "all";
}
