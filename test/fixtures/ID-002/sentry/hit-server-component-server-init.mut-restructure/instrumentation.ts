import { init } from "@sentry/nextjs";

const serverOptions = { dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 };

export async function register() {
  const runtime = process.env.NEXT_RUNTIME;
  if (runtime === "nodejs") init(serverOptions);
  if (runtime === "edge") await import("./sentry.edge.config");
}
