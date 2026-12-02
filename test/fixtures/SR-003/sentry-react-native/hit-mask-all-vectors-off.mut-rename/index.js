import * as Monitor from "@sentry/react-native";
Monitor.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  replaysSessionSampleRate: 0.1,
  integrations: [Monitor.mobileReplayIntegration({ maskAllVectors: false })], // expect: SR-003 code
});
