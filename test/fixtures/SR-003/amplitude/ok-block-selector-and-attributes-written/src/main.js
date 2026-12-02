import * as amplitude from "@amplitude/analytics-browser";
import { sessionReplayPlugin } from "@amplitude/plugin-session-replay-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });
amplitude.add(sessionReplayPlugin({ sampleRate: 1, privacyConfig: { defaultMaskLevel: "conservative", blockSelector: "img, video, svg", maskAttributes: ["title", "placeholder", "aria-label"] } }));
