import { captureRequestError } from "@sentry/nextjs";

export const register = async () => {
  const runtimeName = process.env.NEXT_RUNTIME;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }
  if (runtimeName !== "edge") return;
  await import("../sentry.edge.config");
};

export { captureRequestError as onRequestError };
