import * as Sentry from "@sentry/nextjs";

const start = (): void => {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", tracesSampleRate: 0.1 });
};

export const observability = { start };
