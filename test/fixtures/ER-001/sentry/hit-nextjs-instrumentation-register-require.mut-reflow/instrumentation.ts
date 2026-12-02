export function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") require("./sentry.server.config");
  else require("./sentry.edge.config");
}
