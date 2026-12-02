import { sessionReplayPlugin } from "@amplitude/plugin-session-replay-browser";
const privacyConfig = { defaultMaskLevel: "conservative", blockSelector: "img, video, svg" };
export const replay = sessionReplayPlugin({ sampleRate: 1, privacyConfig }); // expect: SR-030 dashboard
