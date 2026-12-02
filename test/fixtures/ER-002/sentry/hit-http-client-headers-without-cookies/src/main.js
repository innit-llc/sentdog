import * as Sentry from "@sentry/browser";
Sentry.init({
  dsn: "https://public@o1.ingest.example.io/1",
  dataCollection: {
    cookies: false,
    httpHeaders: { request: { deny: ["authorization"] }, response: { deny: ["set-cookie"] } },
  },
  integrations: [Sentry.httpClientIntegration()], // expect: ER-002 code
});
