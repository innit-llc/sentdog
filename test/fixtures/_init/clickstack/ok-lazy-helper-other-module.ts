// A helper that loads a module of the project, whose init is not the SDK's.
async function loadCharts() {
  const mod = await import("./charts");
  return mod.default;
}

loadCharts().then((Charts) => {
  Charts.init({ apiKey: "chart-key", service: "web" });
});
