import * as Sentry from "@sentry/react-native";
Sentry.init({ replaysSessionSampleRate: 0.5, integrations: [Sentry.mobileReplayIntegration()] });
