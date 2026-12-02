import { newTracker as makeTracker } from "@snowplow/browser-tracker";
import { ButtonClickTrackingPlugin as Buttons, enableButtonClickTracking as watchButtons } from "@snowplow/browser-plugin-button-click-tracking";
makeTracker("main", "https://events.example.org", { appId: "store", plugins: [Buttons()] });
watchButtons(); // expect: AC-001 code
