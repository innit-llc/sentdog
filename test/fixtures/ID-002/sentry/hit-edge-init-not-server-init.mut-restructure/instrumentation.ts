import { init } from "@sentry/nextjs";

export async function register() {
  const runtime = process.env.NEXT_RUNTIME;
  if (runtime === "edge") await import("./sentry.edge.config");
}
