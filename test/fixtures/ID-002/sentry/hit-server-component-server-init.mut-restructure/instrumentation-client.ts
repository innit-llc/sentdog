import { init } from "@sentry/nextjs";
const clientOptions = { dsn: "https://public@o1.ingest.example.io/1", enabled: false };
init(clientOptions);
