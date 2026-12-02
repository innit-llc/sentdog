import Usage from "countly-sdk-web";
Usage.init({ app_key: import.meta.env.VITE_STATS_KEY, url: "https://usage.example.org" });
Usage.track_pageview();
Usage.track_links(); // expect: AC-001 code
