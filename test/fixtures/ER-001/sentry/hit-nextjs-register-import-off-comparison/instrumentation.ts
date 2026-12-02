const MONITORING_MODE = "disabled";

export async function register() {
  if (MONITORING_MODE === "disabled") return;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
}
