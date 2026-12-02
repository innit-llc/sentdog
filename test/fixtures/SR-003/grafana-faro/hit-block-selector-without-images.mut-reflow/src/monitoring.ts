import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

initializeFaro({
  url: "https://collector.example.com/collect/app-key-1",
  app: { name: "storefront" },
  instrumentations: [
    ...getWebInstrumentations(),
    new ReplayInstrumentation({
      blockSelector: ".ad-banner", // expect: SR-003 sdk-default
    }),
  ],
});
