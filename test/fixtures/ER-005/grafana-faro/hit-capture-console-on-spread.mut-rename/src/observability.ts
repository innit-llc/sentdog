import { getWebInstrumentations as builtInInstrumentations, initializeFaro as setupFaro } from "@grafana/faro-web-sdk";

setupFaro({
  url: "https://collector.example.com/collect/app-key-7",
  app: { name: "inventory-board" },
  instrumentations: [...builtInInstrumentations({ captureConsole: true })], // expect: ER-005 code
});
