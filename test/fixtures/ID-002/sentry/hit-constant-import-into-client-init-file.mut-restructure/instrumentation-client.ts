import * as Sentry from "@sentry/nextjs";
import * as settings from "./lib/monitoring";

Sentry.init({ dsn: settings.MONITOR_DSN });
