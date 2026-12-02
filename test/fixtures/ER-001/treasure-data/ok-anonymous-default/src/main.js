import Treasure from "td-js-sdk";
export const td = new Treasure({ database: "web_events", writeKey: import.meta.env.VITE_TD_WRITE_KEY });
td.trackPageview("pageviews");
