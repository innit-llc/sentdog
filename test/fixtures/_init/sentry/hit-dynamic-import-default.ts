export async function register(): Promise<void> {
  const { default: Sentry } = await import("@sentry/browser");
  Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" }); // expect-init: sentry sentry-init
}
