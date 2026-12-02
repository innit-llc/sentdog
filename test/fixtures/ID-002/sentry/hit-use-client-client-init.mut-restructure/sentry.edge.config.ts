import { init } from "@sentry/nextjs";
const edgeOptions = { dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 };
init(edgeOptions);
