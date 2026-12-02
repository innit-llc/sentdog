import { PostHog as Tracker } from "posthog-react-native";
export const tracker = new Tracker(process.env.POSTHOG_KEY, { enableSessionReplay: true }); // expect: SR-007 dashboard expect: SR-031 dashboard
