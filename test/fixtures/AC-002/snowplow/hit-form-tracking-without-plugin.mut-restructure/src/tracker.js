import { newTracker } from "@snowplow/browser-tracker";
const settings = { appId: "shop", plugins: [] };
newTracker("sp1", "https://collector.example.com", settings);
