import * as Obs from "@sentry/react-native";
Obs.init({
  replaysSessionSampleRate: 0.2,
  integrations: [Obs.mobileReplayIntegration({ networkDetailAllowUrls: ["/api/orders"] })], // expect: SR-005 code
});
