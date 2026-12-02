import mixpanel from "mixpanel-browser";
import { autocaptureOptions } from "./autocapture.js";
mixpanel.init("fixture-token", { record_console: false, autocapture: autocaptureOptions });
