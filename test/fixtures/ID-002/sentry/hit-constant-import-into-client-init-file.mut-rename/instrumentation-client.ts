import * as Sentry from "@sentry/nextjs";
import { TELEMETRY_DSN } from "./lib/telemetry";

Sentry.init({ dsn: TELEMETRY_DSN });
