import { PostHog } from "posthog-react-native";
const replay = { maskAllTextInputs: false, captureLog: false, captureNetworkTelemetry: false }; // expect: SR-001 dashboard expect: SR-002 dashboard
const options = { enableSessionReplay: true, sessionReplayConfig: replay };
export const posthog = new PostHog(process.env.POSTHOG_KEY, options);
