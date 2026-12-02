import * as Sentry from "@sentry/nextjs";

export async function register() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  const start = (options: { withUsers: boolean }) => {
    if (options.withUsers && dsn) {
      Sentry.init({
        dsn,
        tracesSampleRate: 0.1,
        sendDefaultPii: true, // expect: ER-001 code
      });
    }
  };
  start({ withUsers: true });
}

export function onRequestError(error: unknown) {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (dsn) Sentry.captureException(error);
}
