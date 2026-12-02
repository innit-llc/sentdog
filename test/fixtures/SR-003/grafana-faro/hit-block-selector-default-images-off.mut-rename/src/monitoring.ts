import { getWebInstrumentations, initializeFaro as startObservability } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation as SessionRecorder } from "@grafana/faro-instrumentation-replay";

startObservability({
  url: "https://collector.example.com/collect/app-key-3",
  app: { name: "help-center" },
  instrumentations: [
    ...getWebInstrumentations(),
    new SessionRecorder({ // expect: SR-003 sdk-default
      maskAllInputs: true,
      maskTextSelector: "*",
      inlineImages: false,
      recordCrossOriginIframes: false,
    }),
  ],
});
