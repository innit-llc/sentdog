import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

initializeFaro({ url: "https://collector.example.com/collect/app-key-1", app: { name: "storefront" }, instrumentations: [...getWebInstrumentations()] });
