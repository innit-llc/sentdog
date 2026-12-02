import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

const replayOptions = {
  blockSelector: "img, video, picture",
  maskTextSelector: ".secret", // expect: SR-001 sdk-default
};

export function startMonitoring() {
  return initializeFaro({
    url: "https://collector.example.com/collect/app-key-1",
    app: { name: "storefront" },
    instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation(replayOptions)],
  });
}
startMonitoring();
