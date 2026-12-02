import { jitsuClient } from "@jitsu/sdk-js";
export const client = jitsuClient({ // expect: ID-003 unresolved
  key: import.meta.env.VITE_EVENTS_KEY,
  tracking_host: "https://events.example.test",
});
