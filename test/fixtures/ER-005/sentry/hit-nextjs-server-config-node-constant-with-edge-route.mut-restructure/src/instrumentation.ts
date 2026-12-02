export const register = async () => {
  const serverRuntime = process.env.NEXT_RUNTIME === "nodejs";
  const loading = serverRuntime ? import("../sentry.server.config") : Promise.resolve();
  await loading;
};
