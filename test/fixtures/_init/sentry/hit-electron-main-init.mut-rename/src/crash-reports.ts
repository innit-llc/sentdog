import * as CrashReports from "@sentry/electron/main";

CrashReports.init({ dsn: "https://public@o1.ingest.example.io/1" }); // expect-init: sentry sentry-electron-main-init
