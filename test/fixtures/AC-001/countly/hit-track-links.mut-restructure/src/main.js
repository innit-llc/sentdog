import Countly from "countly-sdk-web";
const settings = { app_key: import.meta.env.VITE_USAGE_KEY, url: "https://metrics.example.com" };
Countly.init(settings);
const navigation = document.querySelector("nav");
Countly.track_links(navigation); // expect: AC-001 code
