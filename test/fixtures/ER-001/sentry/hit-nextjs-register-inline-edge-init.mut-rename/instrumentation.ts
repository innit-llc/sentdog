import * as Tracker from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    Tracker.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      tracesSampleRate: 0.1,
      sendDefaultPii: true, // expect: ER-001 code
    });
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    Tracker.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      tracesSampleRate: 0.1,
      sendDefaultPii: true, // expect: ER-001 unresolved
    });
  }
}

export const onRequestError = Tracker.captureRequestError;
