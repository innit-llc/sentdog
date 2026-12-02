import * as Sentry from "@sentry/browser";
Sentry.init({
  dsn: "https://public@o1.ingest.example.io/1",
  dataCollection: {
    cookies: false,
    httpHeaders: {
      request: false,
      response: false,
    },
  },
  integrations: [
    Sentry.httpClientIntegration(), // expect: ER-002 code
  ],
});
