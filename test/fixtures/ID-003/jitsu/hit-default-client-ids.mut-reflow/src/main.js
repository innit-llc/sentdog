import { jitsuAnalytics } from "@jitsu/js";
export const tracker = jitsuAnalytics({ // expect: ID-003 unresolved
  host: "https://events.example.test",
  writeKey: import.meta.env.VITE_EVENTS_KEY,
});
tracker.page();
