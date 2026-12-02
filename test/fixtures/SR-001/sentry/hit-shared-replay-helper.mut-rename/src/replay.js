import * as Faults from "@sentry/browser";

export function buildRecorder() {
  return Faults.replayIntegration({ maskAllText: false }); // expect: SR-001 code expect: SR-030 code
}
