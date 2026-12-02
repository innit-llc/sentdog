import * as Sentry from "@sentry/react-native";
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  replaysSessionSampleRate: 0.1,
  integrations: [
    Sentry.mobileReplayIntegration({
      maskAllText: false, // expect: SR-001 code
    }),
  ],
});
