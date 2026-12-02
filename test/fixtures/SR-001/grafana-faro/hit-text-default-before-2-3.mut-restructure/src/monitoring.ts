import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

const replayOptions = {
  blockSelector: "img, video, picture",
  maskAllInputs: true,
};

export function startMonitoring() {
  return initializeFaro({
    url: "https://collector.example.com/collect/app-key-1",
    app: { name: "storefront" },
    instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation(replayOptions)], // expect: SR-001 sdk-default
  });
}
startMonitoring();
