const load = async () => (await import("posthog-js")).default;

export function startAnalytics(key: string): Promise<void> {
  return load().then((client: import("posthog-js").PostHog) => {
    client.init(key, { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved
  });
}
