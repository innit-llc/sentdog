const TELEMETRY_STATE = "disabled";

export async function register() {
  if (TELEMETRY_STATE === "disabled") return;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./telemetry.server.config");
  }
}
