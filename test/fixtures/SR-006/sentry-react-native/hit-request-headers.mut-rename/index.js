import * as Obs from "@sentry/react-native";
Obs.init({
  replaysSessionSampleRate: 0.2,
  integrations: [Obs.mobileReplayIntegration({
    networkDetailAllowUrls: ["/api/orders"],
    networkCaptureBodies: false,
    networkRequestHeaders: ["Authorization"], // expect: SR-006 code
  })],
});
