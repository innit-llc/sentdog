const MONITORING_ENABLED = false;

export const register = async () => {
  if (MONITORING_ENABLED && process.env.NEXT_RUNTIME === "nodejs") {
    await import("./monitoring/server");
  }
};
