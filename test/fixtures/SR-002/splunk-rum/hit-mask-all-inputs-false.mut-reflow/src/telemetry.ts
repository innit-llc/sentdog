import SplunkRum from "@splunk/otel-web";
import SplunkSessionRecorder from "@splunk/otel-web-session-recorder";

SplunkRum.init({ realm: "us1", rumAccessToken: import.meta.env.VITE_RUM_TOKEN, applicationName: "storefront" });
SplunkSessionRecorder.init({
  realm: "us1",
  rumAccessToken: import.meta.env.VITE_RUM_TOKEN,
  maskAllInputs: false, // expect: SR-002 sdk-default
});
