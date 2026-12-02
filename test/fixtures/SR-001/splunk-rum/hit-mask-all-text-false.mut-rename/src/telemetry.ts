import Rum from "@splunk/otel-web";
import Recorder from "@splunk/otel-web-session-recorder";

Rum.init({ realm: "us1", rumAccessToken: import.meta.env.VITE_RUM_TOKEN, applicationName: "storefront" });
Recorder.init({ realm: "us1", rumAccessToken: import.meta.env.VITE_RUM_TOKEN, maskAllText: false }); // expect: SR-001 sdk-default
