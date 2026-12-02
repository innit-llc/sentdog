import React from "react";
import { PostHogProvider } from "posthog-react-native";
const replayConfig = { maskAllImages: false, captureLog: false, captureNetworkTelemetry: false }; // expect: SR-003 dashboard
const options = { enableSessionReplay: true, sessionReplayConfig: replayConfig };
export const Root = ({ children }) => <PostHogProvider apiKey={process.env.POSTHOG_KEY} options={options}>{children}</PostHogProvider>;
