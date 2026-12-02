const MONITORING_ON = false;

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && MONITORING_ON === true) {
  } else {
    return;
  }
  await import("./sentry.server.config");
}
