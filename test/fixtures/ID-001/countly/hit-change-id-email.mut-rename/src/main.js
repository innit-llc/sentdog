import Metrics from "countly-sdk-web";
Metrics.init({ app_key: import.meta.env.VITE_STATS_KEY, url: "https://stats.example.org" });
export function handleLogin(member) {
  Metrics.change_id(member.email, false); // expect: ID-001 code
}
