import * as Sentry from "@sentry/react-native";
Sentry.init({ dsn: process.env.EXPO_PUBLIC_SENTRY_DSN, replaysSessionSampleRate: 1.0, replaysOnErrorSampleRate: 1.0 });
