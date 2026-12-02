import { PostHog } from "posthog-node";

const client = new PostHog(process.env.POSTHOG_KEY as string, { host: "https://eu.i.posthog.com" });

interface Account { key: string; email: string }

export function afterLogin(ctx: { account: unknown }) {
  client.identify({ distinctId: (ctx.account as Account).email, properties: { plan: "team" } }); // expect: ID-001 code
}
