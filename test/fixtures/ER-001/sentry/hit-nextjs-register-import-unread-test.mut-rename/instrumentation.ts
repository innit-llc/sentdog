import { monitoringLaunched } from "./lib/launch";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && monitoringLaunched()) {
    await import("./monitoring.server.config");
  }
}
