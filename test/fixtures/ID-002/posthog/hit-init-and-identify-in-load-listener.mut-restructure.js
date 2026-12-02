import posthog from "posthog-js";
const key = "phc_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg";
const options = { api_host: "https://eu.i.posthog.com" };
window.addEventListener("DOMContentLoaded", () => {
  posthog.init(key, options);
  const traits = { email: account.email }; // expect: ID-002 unresolved
  posthog.identify(account.id, traits);
});
