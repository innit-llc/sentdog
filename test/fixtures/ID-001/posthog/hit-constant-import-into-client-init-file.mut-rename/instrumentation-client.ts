import posthog from "posthog-js";
import { METRICS_KEY } from "./lib/metrics";

posthog.init(METRICS_KEY, { api_host: "https://eu.i.posthog.com" });
