import Countly from "countly-sdk-web";
Countly.init({ app_key: import.meta.env.VITE_METRICS_KEY, url: "https://metrics.example.com" });
export default Countly;
