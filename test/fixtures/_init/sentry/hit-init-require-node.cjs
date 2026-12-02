const Sentry = require("@sentry/node");

Sentry.init({ dsn: process.env.SENTRY_DSN, sendDefaultPii: true }); // expect-init: sentry sentry-init
