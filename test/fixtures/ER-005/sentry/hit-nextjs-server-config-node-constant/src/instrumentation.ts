export async function register() {
  const serverRuntime = process.env.NEXT_RUNTIME === "nodejs";
  if (serverRuntime) {
    await import("../sentry.server.config");
  }
}
