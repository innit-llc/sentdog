import * as Errors from "@sentry/nextjs";

export async function register() {
  const atTheEdge = process.env.NEXT_RUNTIME === "edge";

  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }

  if (atTheEdge) {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Errors.captureRequestError;
