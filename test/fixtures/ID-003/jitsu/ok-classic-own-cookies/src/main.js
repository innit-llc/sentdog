import { jitsuClient } from "@jitsu/sdk-js";
export const client = jitsuClient({ key: import.meta.env.VITE_EVENTS_KEY, capture_3rd_party_cookies: ["app_visit"] });
