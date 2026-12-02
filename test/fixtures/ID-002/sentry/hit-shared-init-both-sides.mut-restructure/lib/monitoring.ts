import { init } from "@sentry/nextjs";

const dsn = "https://public@o1.ingest.example.io/1";
export const startMonitoring = (integrations: unknown[]) => init({ dsn, integrations });
