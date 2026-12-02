import * as Sentry from "@sentry/browser";

// Imported by nothing: a start call here is no evidence that the shipped app records. It is never
// tied to the init; it is reported as a site of its own, here, with everything it supplies unresolved.
Sentry.getReplay()?.start(); // expect-init: sentry sentry-init expect-later: getReplay.start
