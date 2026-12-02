import { captureConsoleIntegration, init } from "@sentry/nextjs";

const options = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1,
  integrations: [captureConsoleIntegration({ levels: ["error"] })], // expect: ER-005 unresolved
};

init(options);
