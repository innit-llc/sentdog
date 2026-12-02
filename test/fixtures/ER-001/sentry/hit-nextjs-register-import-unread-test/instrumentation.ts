import { tracingRolledOut } from "./lib/rollout";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && tracingRolledOut()) {
    await import("./sentry.server.config");
  }
}
