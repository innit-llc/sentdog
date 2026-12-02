import * as amplitude from "@amplitude/analytics-browser";
amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: { elementInteractions: false } });
