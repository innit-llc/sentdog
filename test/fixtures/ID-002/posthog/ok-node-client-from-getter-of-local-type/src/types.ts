export interface PostHog {
  identify(event: { distinctId: string; properties: Record<string, string> }): void;
}
