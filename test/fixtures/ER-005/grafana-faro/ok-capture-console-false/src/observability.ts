import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

initializeFaro({
  url: "https://collector.example.com/collect/app-key-4",
  app: { name: "field-service" },
  instrumentations: [...getWebInstrumentations({ captureConsole: false })],
});
