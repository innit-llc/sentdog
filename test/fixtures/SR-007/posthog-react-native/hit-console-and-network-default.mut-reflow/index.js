import { PostHog } from "posthog-react-native";
export const posthog = new PostHog( // expect: SR-007 dashboard expect: SR-031 dashboard
  process.env.POSTHOG_KEY,
  { enableSessionReplay: true },
);
