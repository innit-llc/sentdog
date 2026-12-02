import { PostHog } from "posthog-node";

const client = new PostHog(process.env.POSTHOG_KEY as string, { host: "https://eu.i.posthog.com" });

interface SessionUser { id: string; email: string }

export function onSignIn(session: { user: unknown }) {
  client.identify({ distinctId: (session.user as SessionUser).id, properties: { plan: "team" } });
}
