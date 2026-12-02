import { newTracker } from "@snowplow/browser-tracker";
import * as buttons from "@snowplow/browser-plugin-button-click-tracking";
const plugins = [buttons.ButtonClickTrackingPlugin()];
newTracker("sp1", "https://collector.example.com", { appId: "shop", plugins });
buttons.enableButtonClickTracking({ filter: { denylist: ["no-track"] } }, ["sp1"]); // expect: AC-001 code
