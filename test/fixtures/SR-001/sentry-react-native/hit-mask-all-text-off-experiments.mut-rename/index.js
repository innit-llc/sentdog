import * as Errors from "@sentry/react-native";
Errors.init({
  _experiments: { replaysSessionSampleRate: 1.0 },
  integrations: [Errors.mobileReplayIntegration({ maskAllText: false })], // expect: SR-001 code
});
