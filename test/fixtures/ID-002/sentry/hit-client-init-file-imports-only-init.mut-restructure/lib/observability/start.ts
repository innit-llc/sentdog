import { init } from "@sentry/nextjs";

const options = { dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 };

init(options);

export const TELEMETRY_READY = true;
