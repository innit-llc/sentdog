import { RudderAnalytics as Pipeline } from "@rudderstack/analytics-js";
export const pipeline = new Pipeline();
pipeline.load(import.meta.env.VITE_PIPELINE_KEY, "https://collect.example.org");
export function handleLogin(member) {
  pipeline.identify(member.key, { phone: member.mobile }); // expect: ID-002 code
}
