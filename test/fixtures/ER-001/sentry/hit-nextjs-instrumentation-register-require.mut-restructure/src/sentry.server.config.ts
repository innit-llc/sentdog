import { init } from "@sentry/nextjs";
const serverOptions = {
  dsn: "https://public@o1.ingest.example.io/1",
  tracesSampleRate: 0.2,
  sendDefaultPii: true, // expect: ER-001 code
};
init(serverOptions);
