import * as product from "@amplitude/analytics-browser";
const settings = { remote: window.location.hash === "#remote" };
product.init("another-key", { fetchRemoteConfig: settings.remote, autocapture: { elementInteractions: true } }); // expect: AC-001 unresolved
