import { init } from "@sentry/nextjs";
const serverOptions = { tracesSampleRate: 0.1, sendDefaultPii: true }; // expect: ER-001 code
init(serverOptions);
