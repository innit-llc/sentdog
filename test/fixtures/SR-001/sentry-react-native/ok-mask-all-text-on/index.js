import * as Sentry from "@sentry/react-native";
Sentry.init({
  replaysSessionSampleRate: 1.0,
  integrations: [Sentry.mobileReplayIntegration({ maskAllText: true, maskAllImages: true, maskAllVectors: true })],
});
