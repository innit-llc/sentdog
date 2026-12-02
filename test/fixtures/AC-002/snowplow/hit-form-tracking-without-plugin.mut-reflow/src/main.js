import { newTracker } from "@snowplow/browser-tracker";
import { enableFormTracking } from "@snowplow/browser-plugin-form-tracking";
newTracker(
  "sp1",
  "https://collector.example.com",
  {
    appId: "shop",
    plugins: [],
  },
);
enableFormTracking({ // expect: AC-002 unresolved
  options: { events: ["submit_form"] },
});
