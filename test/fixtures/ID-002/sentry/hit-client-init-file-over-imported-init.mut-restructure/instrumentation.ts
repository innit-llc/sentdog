import * as monitoring from "./lib/observability/monitoring";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") monitoring.startMonitoring();
}
