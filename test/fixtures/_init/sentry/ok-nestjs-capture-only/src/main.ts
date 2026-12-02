import * as Sentry from "@sentry/nestjs";

export function report(error: unknown): void {
  Sentry.captureException(error);
}
