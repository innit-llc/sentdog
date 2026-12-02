import mixpanel from "mixpanel-browser";
import { analyticsOptions } from "./analytics-options.js";
const token = "fixture-token";
mixpanel.init(token, analyticsOptions);
