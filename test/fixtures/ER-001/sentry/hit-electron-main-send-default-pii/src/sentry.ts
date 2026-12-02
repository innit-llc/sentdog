import * as Sentry from "@sentry/electron/main";

Sentry.init({
  dsn: "https://public@o1.ingest.example.io/1",
  sendDefaultPii: true, // expect: ER-001 code
});
