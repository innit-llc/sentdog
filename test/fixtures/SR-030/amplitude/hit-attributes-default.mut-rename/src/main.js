import * as product from "@amplitude/analytics-browser";
import { sessionReplayPlugin as recorder } from "@amplitude/plugin-session-replay-browser";
product.init("other-key", { fetchRemoteConfig: false, autocapture: false });
product.add(recorder({ sampleRate: 0.2, privacyConfig: { defaultMaskLevel: "conservative", blockSelector: "img, picture, video" } })); // expect: SR-030 dashboard
