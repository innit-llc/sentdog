import * as ErrorReporting from "@sentry/nextjs";

export default async function bootReporting() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    ErrorReporting.init({
      dsn: process.env.NEXT_PUBLIC_REPORTING_DSN,
      tracesSampleRate: 0.25,
      sendDefaultPii: true, // expect: ER-001 code
    });
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    ErrorReporting.init({
      dsn: process.env.NEXT_PUBLIC_REPORTING_DSN,
      sendDefaultPii: true, // expect: ER-001 unresolved
    });
  }
}
