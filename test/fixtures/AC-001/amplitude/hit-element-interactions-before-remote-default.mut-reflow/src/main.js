import * as amplitude from "@amplitude/analytics-browser";

amplitude.init(
  "project-key",
  {
    autocapture: { // expect: AC-001 code
      elementInteractions: true,
    },
  },
);
