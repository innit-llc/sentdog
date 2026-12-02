import Treasure from "td-js-sdk";
const signed = { startInSignedMode: true }; // expect: ER-001 code
export const td = new Treasure({ database: "web_events", writeKey: import.meta.env.VITE_TD_WRITE_KEY, ...signed });
