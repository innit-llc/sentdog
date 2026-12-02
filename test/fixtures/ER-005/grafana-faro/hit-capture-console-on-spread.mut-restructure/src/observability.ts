import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

const instrumentationOptions = {
  trackNavigation: false,
  captureConsole: true, // expect: ER-005 code
};

initializeFaro({
  url: "https://collector.example.com/collect/app-key-4",
  app: { name: "field-service" },
  instrumentations: [...getWebInstrumentations(instrumentationOptions)],
});
