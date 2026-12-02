import * as Sentry from '@sentry/nextjs'
export const MONITORING_RELEASE = '2026.11'
function once(run: () => void): () => void {
  let done = false
  return () => { if (done) return; done = true; run() }
}
export const startMonitoring = once(
  () => {
    Sentry.init({
      dsn: 'https://public@o1.ingest.example.io/1',
      release: MONITORING_RELEASE,
    })
  },
)
