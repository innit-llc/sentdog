import mixpanel from "mixpanel-browser";
import { replayRate } from "./replay-rate.js";
mixpanel.init("fixture-token", { record_sessions_percent: replayRate }); // expect: SR-007 sdk-default
