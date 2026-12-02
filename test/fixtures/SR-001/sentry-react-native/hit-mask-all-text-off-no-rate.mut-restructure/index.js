import { init, mobileReplayIntegration } from "@sentry/react-native";
const options = { dsn: process.env.EXPO_PUBLIC_SENTRY_DSN, integrations: [mobileReplayIntegration({ maskAllText: false })] }; // expect: SR-001 unresolved
init(options);
