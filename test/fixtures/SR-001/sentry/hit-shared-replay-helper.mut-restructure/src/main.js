import * as Sentry from "@sentry/browser";
import { createReplay } from "./replay.js";

const integrations = [createReplay()];
Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.1, integrations });
