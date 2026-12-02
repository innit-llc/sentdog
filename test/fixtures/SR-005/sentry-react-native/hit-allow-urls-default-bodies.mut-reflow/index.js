import * as Sentry from "@sentry/react-native";
Sentry.init({
  replaysSessionSampleRate: 0.2,
  integrations: [
    Sentry.mobileReplayIntegration({
      networkDetailAllowUrls: [ // expect: SR-005 code
        "/api/orders",
      ],
    }),
  ],
});
