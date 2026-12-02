import * as Sentry from "@sentry/nextjs";

export const BUILD_TAG = "b-311";

function firstTimeOnly(work: () => void): () => void {
  let ran = false;
  return () => {
    if (ran) return;
    ran = true;
    work();
  };
}

export const bootTelemetry = firstTimeOnly(() => {
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", release: BUILD_TAG });
});
