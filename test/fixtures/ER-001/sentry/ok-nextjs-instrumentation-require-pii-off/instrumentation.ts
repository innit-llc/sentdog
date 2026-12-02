export function register() {
  if (process.env.NEXT_RUNTIME === "edge") {
    return require("./sentry.edge.config");
  } else {
    return require("./sentry.server.config");
  }
}
