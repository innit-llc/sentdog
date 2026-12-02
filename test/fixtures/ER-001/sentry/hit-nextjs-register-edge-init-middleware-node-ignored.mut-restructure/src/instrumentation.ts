import * as Sentry from "@sentry/nextjs";

export const register = async () => {
  if (process.env.NEXT_RUNTIME !== "edge") {
    Sentry.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      environment: process.env.APP_ENV,
      sendDefaultPii: true, // expect: ER-001 code
    });
    return;
  }
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: process.env.APP_ENV,
    sendDefaultPii: true, // expect: ER-001 code
  });
};
