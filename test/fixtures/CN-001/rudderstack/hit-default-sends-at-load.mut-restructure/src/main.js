import { RudderAnalytics } from "@rudderstack/analytics-js";
import { loadOptions } from "./options.js";
export const analytics = new RudderAnalytics();
analytics.load(import.meta.env.VITE_RS_WRITE_KEY, "https://events.example.com", loadOptions); // expect: CN-001 sdk-default
