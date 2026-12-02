import * as Sentry from "@sentry/react-native";
Sentry.init({
  replaysSessionSampleRate: 0.2,
  integrations: [Sentry.mobileReplayIntegration({
    networkDetailAllowUrls: ["/api/orders"],
    networkCaptureBodies: false,
    networkRequestHeaders: ["Authorization"], // expect: SR-006 code
  })],
});
