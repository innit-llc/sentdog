import { RudderAnalytics as Pipeline } from "@rudderstack/analytics-js";
const pipeline = new Pipeline();
pipeline.load(import.meta.env.VITE_PIPELINE_KEY, "https://collect.example.org", { logLevel: "ERROR" }); // expect: CN-001 sdk-default
export default pipeline;
