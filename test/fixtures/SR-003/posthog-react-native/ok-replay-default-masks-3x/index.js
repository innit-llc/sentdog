import { PostHog } from "posthog-react-native";
export const posthog = new PostHog(process.env.POSTHOG_KEY, { enableSessionReplay: true, sessionReplayConfig: { maskAllTextInputs: true, captureLog: false, captureNetworkTelemetry: false } });
