import { getWebInstrumentations as defaultInstrumentations, initializeFaro as startFaro } from "@grafana/faro-web-sdk";

export function bootTelemetry(flags: { consoleLogs: boolean }) {
  startFaro({
    url: "https://collector.example.com/collect/app-key-9",
    app: { name: "route-planner" },
    instrumentations: [
      ...defaultInstrumentations({
        captureConsole: flags.consoleLogs, // expect: ER-005 unresolved
      }),
    ],
  });
}
