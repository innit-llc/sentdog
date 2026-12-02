export async function register() {
  const onNodeSide = process.env.NEXT_RUNTIME === "nodejs";
  if (onNodeSide) {
    await import("../sentry.server.config");
  }
}
