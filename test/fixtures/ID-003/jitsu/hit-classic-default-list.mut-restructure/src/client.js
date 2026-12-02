import { jitsuClient } from "@jitsu/sdk-js";
const options = { key: import.meta.env.VITE_EVENTS_KEY, tracking_host: "https://events.example.test" };
export const client = jitsuClient(options); // expect: ID-003 unresolved
