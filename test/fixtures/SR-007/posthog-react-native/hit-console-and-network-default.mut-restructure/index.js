import { PostHog } from "posthog-react-native";
const options = { enableSessionReplay: true, sessionReplayConfig: { maskAllImages: true } };
export const posthog = new PostHog(process.env.POSTHOG_KEY, options); // expect: SR-007 dashboard expect: SR-031 dashboard
