import * as analytics from "@amplitude/analytics-browser";
import { sessionReplayPlugin as replay } from "@amplitude/plugin-session-replay-browser";
analytics.init("another-key", { fetchRemoteConfig: false, autocapture: false });
analytics.add(replay({ sampleRate: 0.25 })); // expect: SR-001 dashboard
