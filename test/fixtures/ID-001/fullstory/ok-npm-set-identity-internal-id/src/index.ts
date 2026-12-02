import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function onSignedIn(member: { id: string; email: string }): void {
  FullStory("setIdentity", { uid: member.id });
  FullStory("trackEvent", { name: "Signed In", properties: { plan: "team" } });
}
