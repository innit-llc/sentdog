import * as amplitude from "@amplitude/analytics-browser";
import {
  sessionReplayPlugin,
} from "@amplitude/plugin-session-replay-browser";

amplitude.init("project-key", {
  fetchRemoteConfig: false,
  autocapture: false,
});
amplitude.add(
  sessionReplayPlugin({ // expect: SR-001 dashboard expect: SR-003 dashboard expect: SR-030 dashboard
    sampleRate: 1,
  }),
);
