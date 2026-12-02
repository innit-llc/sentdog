import { jitsuAnalytics } from "@jitsu/js";
const settings = { host: "https://events.example.test", writeKey: import.meta.env.VITE_EVENTS_KEY };
export const tracker = jitsuAnalytics(settings); // expect: ID-003 unresolved
