import { tracingRolledOut } from "./lib/rollout";

export { default as register } from "./lib/observability";

export async function preload() {
  if (process.env.NEXT_RUNTIME === "nodejs" && tracingRolledOut()) {
    await import("./sentry.server.config");
  }
}
