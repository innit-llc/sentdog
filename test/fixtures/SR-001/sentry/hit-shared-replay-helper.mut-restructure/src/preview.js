import * as Sentry from "@sentry/browser";
import { createReplay } from "./replay.js";

// Not loaded by any page: its init reaches the same written value at "could not resolve".
Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.1, integrations: [createReplay()] });
