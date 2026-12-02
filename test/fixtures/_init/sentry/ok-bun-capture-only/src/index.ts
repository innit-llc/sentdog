import * as Sentry from "@sentry/bun";

export function report(error: unknown): void {
  Sentry.captureException(error);
}
