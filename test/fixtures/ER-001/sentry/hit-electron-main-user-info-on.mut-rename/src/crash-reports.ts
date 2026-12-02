import * as CrashReports from "@sentry/electron/main";

CrashReports.init({ dsn: "https://public@o1.ingest.example.io/1", dataCollection: { userInfo: true } }); // expect: ER-001 code
