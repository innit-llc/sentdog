import { rollout } from "./lib/rollout";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  if (!rollout.tracing) {
    return;
  }
  require("./sentry.server.config");
}
