import * as productEvents from "@amplitude/analytics-browser";
import { sessionReplayPlugin as recorderPlugin } from "@amplitude/plugin-session-replay-browser";
productEvents.init(process.env.ANALYTICS_KEY, { autocapture: false });
productEvents.add(recorderPlugin({ sampleRate: 0.5 })); // expect: SR-001 dashboard expect: SR-003 dashboard expect: SR-030 dashboard
