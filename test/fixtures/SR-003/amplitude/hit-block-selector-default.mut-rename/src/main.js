import * as analytics from "@amplitude/analytics-browser";
import { sessionReplayPlugin as replay } from "@amplitude/plugin-session-replay-browser";
analytics.init("another-key", { fetchRemoteConfig: false, autocapture: false });
analytics.add(replay({ sampleRate: 0.5 })); // expect: SR-001 dashboard expect: SR-003 dashboard expect: SR-030 dashboard
