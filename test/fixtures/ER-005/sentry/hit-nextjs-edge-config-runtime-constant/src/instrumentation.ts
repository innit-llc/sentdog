import * as Sentry from "@sentry/nextjs";

export async function register() {
  const onEdgeRuntime = process.env.NEXT_RUNTIME === "edge";

  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }

  if (onEdgeRuntime) {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
