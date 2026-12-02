import { init, mobileReplayIntegration } from "@sentry/react-native";
const replay = mobileReplayIntegration({ maskAllVectors: false }); // expect: SR-003 code
init({ dsn: process.env.EXPO_PUBLIC_SENTRY_DSN, replaysOnErrorSampleRate: 1.0, integrations: [replay] });
