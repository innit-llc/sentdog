import * as Tracker from "@sentry/react-native";
Tracker.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  integrations: [Tracker.mobileReplayIntegration({ maskAllText: false })], // expect: SR-001 unresolved
});
