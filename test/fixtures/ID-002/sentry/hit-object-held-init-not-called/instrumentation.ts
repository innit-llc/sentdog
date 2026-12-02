import { monitoring } from "./lib/monitoring";

export async function register() {
  monitoring.start();
}
