import { startServerMonitoring } from "./lib/monitoring-server";

export async function register() {
  startServerMonitoring();
}
