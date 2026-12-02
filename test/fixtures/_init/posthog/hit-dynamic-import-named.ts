export function startAnalytics(): void {
  import("posthog-js").then(({ posthog }) => {
    posthog.init("phc_Q7w8E9r0Q7w8E9r0Q7w8E9r0Q7w8E9r0Q7w8E9r0", { api_host: "https://eu.i.posthog.com" }); // expect-init: posthog posthog-init
  });
}
