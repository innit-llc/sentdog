import { startMonitoring } from "./lib/monitoring";

export async function register() {
  startMonitoring();
}
