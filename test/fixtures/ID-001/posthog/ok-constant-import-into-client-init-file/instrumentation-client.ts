import posthog from "posthog-js";
import { ANALYTICS_KEY } from "./lib/analytics";

posthog.init(ANALYTICS_KEY, { api_host: "https://eu.i.posthog.com" });
