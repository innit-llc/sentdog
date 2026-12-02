import { getWebInstrumentations, initializeFaro } from "@grafana/faro-web-sdk";

export function startMonitoring(options: { consoleEnabled: boolean; endpoint: string }) {
  const defaults = getWebInstrumentations({
    enablePerformanceInstrumentation: false,
    captureConsole: options.consoleEnabled, // expect: ER-005 unresolved
  });
  return initializeFaro({
    url: options.endpoint,
    app: { name: "field-service" },
    instrumentations: [...defaults],
  });
}
