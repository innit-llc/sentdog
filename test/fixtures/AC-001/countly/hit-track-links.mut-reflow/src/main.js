import Countly from "countly-sdk-web";
Countly.init({
  app_key: import.meta.env.VITE_USAGE_KEY,
  url: "https://metrics.example.com",
});
Countly.track_sessions(); Countly.track_links(); // expect: AC-001 code
