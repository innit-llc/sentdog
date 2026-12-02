import * as amplitude from "@amplitude/analytics-browser";
import { sessionReplayPlugin } from "@amplitude/plugin-session-replay-browser";
const replayOptions = { sampleRate: 1 };
const plugin = sessionReplayPlugin(replayOptions); // expect: SR-001 dashboard
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
amplitude.add(plugin);
