import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function onProfile(user: { id: string; plan: string }): void {
  FullStory.identify(user.id, { plan: user.plan });
}
