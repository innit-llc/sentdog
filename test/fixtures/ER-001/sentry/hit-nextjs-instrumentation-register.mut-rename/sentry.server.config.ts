import * as Monitoring from "@sentry/nextjs";
Monitoring.init({
  dsn: "https://public@o1.ingest.example.io/1",
  tracesSampleRate: 0.2,
  sendDefaultPii: true, // expect: ER-001 code
});
