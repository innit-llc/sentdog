import Analytics from "posthog-react-native";
export const client = new Analytics(process.env.POSTHOG_KEY, { enableSessionReplay: true, sessionReplayConfig: { maskAllTextInputs: false, captureLog: false, captureNetworkTelemetry: false } }); // expect: SR-001 dashboard expect: SR-002 dashboard
