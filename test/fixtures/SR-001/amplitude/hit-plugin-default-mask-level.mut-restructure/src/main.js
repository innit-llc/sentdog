import * as amplitude from "@amplitude/analytics-browser";
import { replay } from "./replay.js";

const options = { autocapture: false };
amplitude.init("project-key", options);
amplitude.add(replay);
