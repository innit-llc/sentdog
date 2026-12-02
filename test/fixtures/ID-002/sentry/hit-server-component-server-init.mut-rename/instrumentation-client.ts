import * as Monitoring from "@sentry/nextjs";
Monitoring.init({ dsn: "https://public@o1.ingest.example.io/1", enabled: false });
