import { init, mobileReplayIntegration } from "@sentry/react-native";
const replay = mobileReplayIntegration({ maskAllText: false }); // expect: SR-001 code
init({ dsn: process.env.EXPO_PUBLIC_SENTRY_DSN, replaysOnErrorSampleRate: 1.0, integrations: [replay] });
