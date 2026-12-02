import { jitsuAnalytics as createEvents } from "@jitsu/js";
export const events = createEvents({ host: "https://collect.example.test", writeKey: import.meta.env.VITE_COLLECT_KEY }); // expect: ID-003 unresolved
events.page();
