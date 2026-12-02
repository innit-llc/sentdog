import Treasure from "td-js-sdk";
export const td = new Treasure({
  database: "web_events",
  writeKey: import.meta.env.VITE_TD_WRITE_KEY,
  startInSignedMode: true, // expect: ER-001 code
});
td.trackPageview("pageviews");
