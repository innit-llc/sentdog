// A helper loads the SDK on demand; the init runs in the callback given its result.
async function loadMonitor() {
  const mod = await import("@hyperdx/browser");
  return mod.default;
}

export function startMonitoring(apiKey: string) {
  loadMonitor().then((Monitor) => {
    Monitor.init({ apiKey, service: "web" }); // expect-init: clickstack hyperdx-init
  });
}
