import { RudderAnalytics } from "@rudderstack/analytics-js";
export const analytics = new RudderAnalytics();
analytics.load(
  import.meta.env.VITE_RS_WRITE_KEY,
  "https://events.example.com",
  { logLevel: "ERROR" },
);
export function onSignedIn(account) {
  analytics.identify(
    account.email, // expect: ID-001 code
    { plan: account.plan },
  );
}
