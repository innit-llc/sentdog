import { newTracker } from "@snowplow/browser-tracker";
import {
  ButtonClickTrackingPlugin,
  enableButtonClickTracking,
} from "@snowplow/browser-plugin-button-click-tracking";
newTracker("sp1", "https://collector.example.com", {
  appId: "shop",
  plugins: [ButtonClickTrackingPlugin()],
});
enableButtonClickTracking( // expect: AC-001 code
  {},
);
