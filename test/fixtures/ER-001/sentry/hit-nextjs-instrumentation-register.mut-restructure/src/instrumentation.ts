export const register = async () => {
  switch (process.env.NEXT_RUNTIME) {
    case "nodejs":
      await import("./sentry.server.config");
      break;
    case "edge":
      await import("./sentry.edge.config");
      break;
  }
};
