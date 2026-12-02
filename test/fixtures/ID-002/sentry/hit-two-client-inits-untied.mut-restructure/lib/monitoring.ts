import { init } from "@sentry/nextjs";
export const pageOptions = { dsn: "https://public@o1.ingest.example.io/2", tracesSampleRate: 0.1 };
init(pageOptions);
