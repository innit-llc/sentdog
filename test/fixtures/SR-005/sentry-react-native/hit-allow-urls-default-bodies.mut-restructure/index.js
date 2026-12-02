import { init, mobileReplayIntegration } from "@sentry/react-native";
const allowed = ["/api/orders"]; // expect: SR-005 code
const replay = mobileReplayIntegration({ networkDetailAllowUrls: allowed });
init({ replaysSessionSampleRate: 0.2, integrations: [replay] });
