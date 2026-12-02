import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

export function startMonitoring(endpoint: string) {
  initializeFaro({
    url: endpoint,
    app: { name: "field-service" },
    instrumentations: [...getWebInstrumentations({ captureConsole: false, trackNavigation: true })],
  });
}
