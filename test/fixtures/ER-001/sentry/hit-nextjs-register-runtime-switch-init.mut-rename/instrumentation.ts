import * as Crashes from "@sentry/nextjs";

export async function register() {
  switch (process.env.NEXT_RUNTIME) {
    case "nodejs":
      break;
    default:
      return;
  }

  Crashes.init({
    dsn: process.env.SENTRY_DSN,
    tracesSampleRate: 0.1,
    sendDefaultPii: true, // expect: ER-001 code
  });
}
