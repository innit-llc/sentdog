import { PostHog } from "posthog-react-native";
export const posthog = new PostHog(process.env.POSTHOG_KEY, { enableSessionReplay: true }); // expect: SR-007 dashboard expect: SR-031 dashboard
