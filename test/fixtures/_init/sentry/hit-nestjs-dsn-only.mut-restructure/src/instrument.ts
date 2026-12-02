import { init } from "@sentry/nestjs";

const options = { dsn: "https://public@o1.ingest.example.io/1" };

init(options); // expect-init: sentry sentry-init
