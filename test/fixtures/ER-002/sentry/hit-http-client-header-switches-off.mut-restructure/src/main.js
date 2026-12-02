import * as Sentry from "@sentry/browser";
import { dataCollection } from "./collection.js";

const integrations = [Sentry.httpClientIntegration()]; // expect: ER-002 code
Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", dataCollection, integrations });
