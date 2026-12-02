import * as amplitude from "@amplitude/analytics-browser";
import { replay } from "./replay.js";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
amplitude.add(replay);
