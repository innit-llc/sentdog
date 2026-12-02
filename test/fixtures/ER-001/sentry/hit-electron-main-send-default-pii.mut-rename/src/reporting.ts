import * as Reporting from "@sentry/electron/main";

Reporting.init({
  dsn: "https://public@o2.ingest.example.io/2",
  sendDefaultPii: true, // expect: ER-001 code
});
