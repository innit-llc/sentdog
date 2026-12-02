import Metrics from "countly-sdk-web";
Metrics.init({ app_key: import.meta.env.VITE_STATS_KEY, url: "https://stats.example.org" });
export function handleLogin(member) {
  Metrics.user_details({ phone: member.mobile }); // expect: ID-002 code
}
