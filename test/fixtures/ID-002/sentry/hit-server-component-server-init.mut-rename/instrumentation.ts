import * as Monitoring from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    Monitoring.init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 });
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}
