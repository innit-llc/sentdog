import * as Sentry from "@sentry/react-native";
Sentry.init({
  _experiments: {
    replaysSessionSampleRate: 1.0,
  },
  integrations: [Sentry.mobileReplayIntegration({
    maskAllText: false, // expect: SR-001 code
  })],
});
