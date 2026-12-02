import React from "react";
import { PostHogProvider } from "posthog-react-native";
export const Root = ({ children }) => <PostHogProvider apiKey={process.env.POSTHOG_KEY} options={{ enableSessionReplay: true, sessionReplayConfig: { maskAllImages: false, captureLog: false, captureNetworkTelemetry: false } }}>{children}</PostHogProvider>; // expect: SR-003 dashboard
