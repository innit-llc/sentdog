import { bootTelemetry } from "./lib/telemetry";

requestIdleCallback(bootTelemetry);
