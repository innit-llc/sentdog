import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function onSignedIn(member: { id: string; tier: string }): void {
  FullStory("setIdentity", { uid: member.id, properties: { plan: member.tier } });
}
