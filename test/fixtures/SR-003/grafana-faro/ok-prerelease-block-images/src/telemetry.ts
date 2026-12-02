import { initializeFaro, getWebInstrumentations } from "@grafana/faro-web-sdk";
import { ReplayInstrumentation } from "@grafana/faro-instrumentation-replay";

initializeFaro({
  url: "https://collector.example.com/collect/app-key-2",
  app: { name: "ticket-desk", version: "4.2.0" },
  instrumentations: [...getWebInstrumentations(), new ReplayInstrumentation({ blockSelector: "img, picture, video, svg" })],
});
