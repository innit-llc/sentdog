const Sentry = require("@sentry/nextjs");

function startNode() {
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    tracesSampleRate: 0.25,
    sendDefaultPii: true, // expect: ER-001 code
  });
}

exports.register = async function () {
  if (process.env.NEXT_RUNTIME !== "edge") {
    startNode();
    return;
  }
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    sendDefaultPii: true, // expect: ER-001 unresolved
  });
};
