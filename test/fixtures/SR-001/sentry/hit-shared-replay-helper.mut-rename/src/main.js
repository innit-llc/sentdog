import * as Faults from "@sentry/browser";
import { buildRecorder } from "./replay.js";

Faults.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.1, integrations: [buildRecorder()] });
