import { init as startMonitoring, httpClientIntegration as failedRequests } from "@sentry/browser";
startMonitoring({
  dsn: process.env.MONITORING_DSN,
  dataCollection: {
    cookies: false,
    httpHeaders: { request: { deny: ["x-session"] }, response: { deny: ["x-account"] } },
  },
  integrations: [failedRequests()], // expect: ER-002 code
});
