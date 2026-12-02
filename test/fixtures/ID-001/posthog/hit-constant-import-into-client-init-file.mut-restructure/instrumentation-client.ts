import posthog from "posthog-js";
import { ANALYTICS_KEY as key } from "./lib/analytics";

posthog.init(key, { api_host: "https://eu.i.posthog.com" });
