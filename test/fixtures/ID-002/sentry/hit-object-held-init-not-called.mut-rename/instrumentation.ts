import { telemetry } from "./lib/telemetry";

export async function register() {
  telemetry.boot();
}
