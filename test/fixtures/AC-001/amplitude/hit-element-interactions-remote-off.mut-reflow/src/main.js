import * as amplitude from "@amplitude/analytics-browser";

amplitude.init(
  "project-key",
  {
    fetchRemoteConfig: false,
    autocapture: { // expect: AC-001 code
      elementInteractions: true,
    },
  },
);
