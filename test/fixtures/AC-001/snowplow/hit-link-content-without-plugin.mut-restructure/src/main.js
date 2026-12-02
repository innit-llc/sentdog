import "./tracker.js";
import { enableLinkClickTracking } from "@snowplow/browser-plugin-link-click-tracking";
const linkOptions = { trackContent: true }; // expect: AC-001 unresolved
enableLinkClickTracking(linkOptions);
