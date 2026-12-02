import * as fullstory from "@fullstory/browser";

fullstory.init({ orgId: "o-7QX4K2-na1" });

export function onSignedIn(member: { id: string; email: string }): void {
  const properties = { email: member.email }; // expect: ID-002 code
  fullstory.FullStory("setIdentity", { uid: member.id, properties });
}
