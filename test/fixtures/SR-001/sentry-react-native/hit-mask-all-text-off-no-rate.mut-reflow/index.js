import * as Sentry from "@sentry/react-native";
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  integrations: [
    Sentry.mobileReplayIntegration({
      maskAllText: false, // expect: SR-001 unresolved
    }),
  ],
});
