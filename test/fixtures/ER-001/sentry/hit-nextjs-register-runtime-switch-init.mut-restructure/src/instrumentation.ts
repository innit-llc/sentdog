import * as Sentry from "@sentry/nextjs";

export const register = async () => {
  switch (process.env.NEXT_RUNTIME) {
    case "edge":
    case "browser":
      return;
  }
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    tracesSampleRate: 0.1,
    sendDefaultPii: true, // expect: ER-001 code
  });
};
