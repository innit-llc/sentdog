import * as Monitor from "@sentry/react-native";
Monitor.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  replaysSessionSampleRate: 0.1,
  integrations: [Monitor.mobileReplayIntegration({ maskAllText: false })], // expect: SR-001 code
});
