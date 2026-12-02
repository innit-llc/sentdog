import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    Sentry.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      tracesSampleRate: 0.2,
      sendDefaultPii: true, // expect: ER-001 code
    });
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    const startEdge = () =>
      Sentry.init({
        dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
        sendDefaultPii: true, // expect: ER-001 unresolved
      });
    startEdge();
  }
}
