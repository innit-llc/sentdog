import { loadMonitor } from "./load-monitor";

const Monitor = await loadMonitor();
Monitor.init({ apiKey: "fixture-key", service: "web" }); // expect-init: clickstack hyperdx-init
