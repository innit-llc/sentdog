const MONITORING_ENABLED = false;

export async function register() {
  if (!MONITORING_ENABLED) return;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
}
