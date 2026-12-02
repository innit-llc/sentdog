import { init } from "@sentry/node";

const options = {
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
};
init(options); // expect: AI-001 sdk-default
