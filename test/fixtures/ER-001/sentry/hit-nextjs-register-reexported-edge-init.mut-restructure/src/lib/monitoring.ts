import * as Sentry from "@sentry/nextjs";

const traced = <T,>(fn: T): T => fn;

async function startMonitoring() {
  switch (process.env.NEXT_RUNTIME) {
    case "nodejs":
      Sentry.init({
        dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
        tracesSampleRate: 0.2,
        sendDefaultPii: true, // expect: ER-001 code
      });
      break;
    case "edge":
      await import("@sentry/nextjs").then((EdgeSdk) =>
        EdgeSdk.init({
          dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
          sendDefaultPii: true, // expect: ER-001 unresolved
        }),
      );
      break;
  }
}

export const register = traced(startMonitoring);
