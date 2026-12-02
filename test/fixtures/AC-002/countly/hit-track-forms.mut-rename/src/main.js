import Metrics from "countly-sdk-web";
Metrics.init({ app_key: import.meta.env.VITE_STATS_KEY, url: "https://stats.example.org" });
Metrics.track_forms(document.getElementById("checkout")); // expect: AC-002 code
