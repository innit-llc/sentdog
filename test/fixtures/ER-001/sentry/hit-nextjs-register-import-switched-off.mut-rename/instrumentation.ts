const ERROR_REPORTING_ON = false;

export async function register() {
  if (!ERROR_REPORTING_ON) return;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
}
