import productAnalytics from "posthog-js";
document.addEventListener("readystatechange", function onReady() {
  productAnalytics.init("phc_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg", { api_host: "https://eu.i.posthog.com" });
  productAnalytics.identify(member.id, { email: member.email }); // expect: ID-002 unresolved
});
