import Countly from "countly-sdk-web";
Countly.init({ app_key: import.meta.env.VITE_METRICS_KEY, url: "https://metrics.example.com" });
export function onSignedIn(account) {
  Countly.user_details({
    organization: account.company,
    name: account.displayName, // expect: ID-002 code
  });
}
