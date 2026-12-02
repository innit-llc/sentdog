import mixpanel from "mixpanel-browser";
import { captureOptions } from "./capture.js";
mixpanel.init("fixture-token", { record_console: false, autocapture: captureOptions });
