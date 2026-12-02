import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

export function startMonitoring(settings: { forwardConsole: boolean }) {
  initializeFaro({
    url: "https://collector.example.com/collect/app-key-4",
    app: { name: "field-service" },
    instrumentations: [
      ...getWebInstrumentations({
        captureConsole: settings.forwardConsole, // expect: ER-005 unresolved
      }),
    ],
  });
}
