import { jitsuAnalytics } from "@jitsu/js";
export const tracker = jitsuAnalytics({ host: "https://events.example.test", writeKey: import.meta.env.VITE_EVENTS_KEY }); // expect: ID-003 unresolved
tracker.page();
