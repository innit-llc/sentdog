import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

const replayOptions = {
  maskAllInputs: true,
  maskTextSelector: "*",
  inlineImages: false,
  recordCrossOriginIframes: false,
};

export function startMonitoring() {
  return initializeFaro({
    url: "https://collector.example.com/collect/app-key-3",
    app: { name: "help-center" },
    instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation(replayOptions)], // expect: SR-003 sdk-default
  });
}
startMonitoring();
