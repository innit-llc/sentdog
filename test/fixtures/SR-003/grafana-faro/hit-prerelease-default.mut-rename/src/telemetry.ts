import { initializeFaro as bootFaro, getWebInstrumentations as webDefaults } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation as SessionReplay } from "@grafana/faro-instrumentation-replay";

bootFaro({
  url: "https://collector.example.com/collect/app-key-2",
  app: { name: "ticket-desk", version: "4.2.0" },
  instrumentations: [
    ...webDefaults(),
    new SessionReplay({ maskAllInputs: true }), // expect: SR-003 sdk-default
  ],
});
