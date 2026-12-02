import { captureRequestError } from "@sentry/nextjs";

export const register = async () => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
    return;
  }
  await import("../sentry.edge.config");
};

export { captureRequestError as onRequestError };
