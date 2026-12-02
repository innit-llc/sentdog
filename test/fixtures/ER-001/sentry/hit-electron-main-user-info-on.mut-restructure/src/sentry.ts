import { init } from "@sentry/electron/main";

const dataCollection = { userInfo: true }; // expect: ER-001 code

init({ dsn: "https://public@o1.ingest.example.io/1", dataCollection });
