import * as Sentry from '@sentry/nextjs'
export const MONITORING_RELEASE = '2026.11'
function startMonitoring() {
  Sentry.init({
    dsn: 'https://public@o1.ingest.example.io/1',
    release: MONITORING_RELEASE,
  })
}
export default startMonitoring
