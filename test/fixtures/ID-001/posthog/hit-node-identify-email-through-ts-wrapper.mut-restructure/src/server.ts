import { PostHog } from "posthog-node";

const client = new PostHog(process.env.POSTHOG_KEY as string, { host: "https://eu.i.posthog.com" });

type Member = { id: string; email: string };

export function onSignIn(member: Member) {
  const distinctId = ((member satisfies Member).email); // expect: ID-001 code
  client.identify({ distinctId });
}
