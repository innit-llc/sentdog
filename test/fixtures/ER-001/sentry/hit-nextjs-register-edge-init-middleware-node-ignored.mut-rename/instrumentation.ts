import * as Monitoring from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    Monitoring.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      environment: process.env.APP_ENV,
      sendDefaultPii: true, // expect: ER-001 code
    });
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    Monitoring.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      environment: process.env.APP_ENV,
      sendDefaultPii: true, // expect: ER-001 code
    });
  }
}
