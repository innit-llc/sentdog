import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { autocapture: { elementInteractions: true } }); // expect: AC-001 code
