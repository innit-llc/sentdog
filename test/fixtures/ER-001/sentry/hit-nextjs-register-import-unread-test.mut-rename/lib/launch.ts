export function monitoringLaunched(): boolean {
  return process.env.MONITORING_LAUNCH === "all";
}
