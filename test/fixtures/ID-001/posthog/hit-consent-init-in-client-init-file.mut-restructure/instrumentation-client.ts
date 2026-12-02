import { analytics } from "./lib/analytics";

const consent = new Promise<void>((resolve) => {
  window.addEventListener("consent-granted", () => resolve(), { once: true });
});

void consent.then(analytics.start);
