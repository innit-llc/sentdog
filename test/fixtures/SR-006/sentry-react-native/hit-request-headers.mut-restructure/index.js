import { init, mobileReplayIntegration } from "@sentry/react-native";
const headers = ["Authorization"]; // expect: SR-006 code
init({
  replaysSessionSampleRate: 0.2,
  integrations: [mobileReplayIntegration({ networkDetailAllowUrls: ["/api/orders"], networkCaptureBodies: false, networkRequestHeaders: headers })],
});
