import { jitsuClient } from "@jitsu/sdk-js";
const cookies = ["_ga", "app_visit"]; // expect: ID-003 unresolved
export const client = jitsuClient({ key: import.meta.env.VITE_EVENTS_KEY, capture_3rd_party_cookies: cookies });
