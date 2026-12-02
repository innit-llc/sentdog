import { PostHog } from "posthog-react-native";
export const posthog = new PostHog(process.env.POSTHOG_KEY, {
  enableSessionReplay: true,
  sessionReplayConfig: {
    maskAllTextInputs: false, // expect: SR-001 dashboard expect: SR-002 dashboard
    captureLog: false, captureNetworkTelemetry: false,
  },
});
