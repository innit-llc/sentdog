import { sessionReplayPlugin } from "@amplitude/plugin-session-replay-browser";

export const replay = sessionReplayPlugin({ sampleRate: 1 }); // expect: SR-001 dashboard expect: SR-003 dashboard expect: SR-030 dashboard
