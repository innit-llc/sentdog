import * as amplitude from "@amplitude/analytics-browser";
const settings = { remote: window.location.hash === "#remote" };

amplitude.init(
  "project-key",
  {
    fetchRemoteConfig: settings.remote,
    autocapture: { // expect: AC-001 unresolved
      elementInteractions: true,
    },
  },
);
