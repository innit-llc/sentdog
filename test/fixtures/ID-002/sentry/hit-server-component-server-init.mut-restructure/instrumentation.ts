import { init } from "@sentry/nextjs";

const serverOptions = { dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 };

export async function register() {
  switch (process.env.NEXT_RUNTIME) {
    case "nodejs":
      init(serverOptions);
      break;
    case "edge":
      await import("./sentry.edge.config");
  }
}
