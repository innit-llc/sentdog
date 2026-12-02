export async function loadMonitor() {
  const { default: Monitor } = await import("@hyperdx/browser");
  return Monitor;
}
