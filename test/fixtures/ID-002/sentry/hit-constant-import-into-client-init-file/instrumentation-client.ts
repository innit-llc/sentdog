import * as Sentry from "@sentry/nextjs";
import { MONITOR_DSN } from "./lib/monitoring";

Sentry.init({ dsn: MONITOR_DSN });
