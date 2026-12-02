import { jitsuAnalytics } from "@jitsu/js";
const privacy = { disableUserIds: false }; // expect: ID-003 unresolved
export const tracker = jitsuAnalytics({ host: "https://events.example.test", writeKey: import.meta.env.VITE_EVENTS_KEY, privacy });
