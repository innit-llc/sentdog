import { replayIntegration } from "@sentry/browser";

const privacy = { maskAllText: false }; // expect: SR-001 code expect: SR-030 code
export const createReplay = () => replayIntegration(privacy);
