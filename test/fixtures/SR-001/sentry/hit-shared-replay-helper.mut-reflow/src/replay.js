import * as Sentry from "@sentry/browser";

export function createReplay() {
  return Sentry.replayIntegration({
    maskAllText: false, // expect: SR-001 code expect: SR-030 code
  });
}
