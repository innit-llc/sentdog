import { init } from "@sentry/electron/main";

const options = { dsn: "https://public@o1.ingest.example.io/1" };

init(options); // expect-init: sentry sentry-electron-main-init
