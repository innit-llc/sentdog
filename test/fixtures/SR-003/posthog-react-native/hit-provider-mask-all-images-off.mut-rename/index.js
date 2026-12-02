import React from "react";
import { PostHogProvider as Analytics } from "posthog-react-native";
export const Shell = ({ children }) => <Analytics apiKey={process.env.POSTHOG_KEY} options={{ enableSessionReplay: true, sessionReplayConfig: { maskAllImages: false, captureLog: false, captureNetworkTelemetry: false } }}>{children}</Analytics>; // expect: SR-003 dashboard
