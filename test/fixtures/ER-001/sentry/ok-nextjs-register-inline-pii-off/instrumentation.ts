import * as Sentry from "@sentry/nextjs";

const EDGE_RUNTIME = "edge";

export async function register() {
  switch (process.env.NEXT_RUNTIME) {
    case EDGE_RUNTIME:
      Sentry.init({ dsn: process.env.NEXT_PUBLIC_SENTRY_DSN, sendDefaultPii: false });
      break;
    default:
      Sentry.init({ dsn: process.env.NEXT_PUBLIC_SENTRY_DSN, tracesSampleRate: 0.1, sendDefaultPii: false });
  }
}
