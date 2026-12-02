import * as Sentry from "@sentry/electron/main";

Sentry.init({ // expect-init: sentry sentry-electron-main-init
  dsn: "https://public@o1.ingest.example.io/1",
});
