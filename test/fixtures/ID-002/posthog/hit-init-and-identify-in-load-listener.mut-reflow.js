import posthog from "posthog-js";
window.addEventListener(
  "DOMContentLoaded",
  () => {
    posthog.init(
      "phc_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg",
      { api_host: "https://eu.i.posthog.com" },
    );
    posthog.identify(
      account.id,
      {
        email: account.email, // expect: ID-002 unresolved
      },
    );
  },
);
