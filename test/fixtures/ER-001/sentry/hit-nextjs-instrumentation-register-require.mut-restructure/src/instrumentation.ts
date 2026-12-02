function register() {
  switch (process.env.NEXT_RUNTIME) {
    case "nodejs":
      require("./sentry.server.config");
      break;
    case "edge":
      require("./sentry.edge.config");
      break;
  }
}

export { register };
