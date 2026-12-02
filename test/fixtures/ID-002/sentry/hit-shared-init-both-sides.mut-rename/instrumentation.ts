import { bootNodeTelemetry } from "./lib/telemetry-node";

export async function register() {
  bootNodeTelemetry();
}
