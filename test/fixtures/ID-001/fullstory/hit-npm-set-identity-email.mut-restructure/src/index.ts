import * as fullstory from "@fullstory/browser";

fullstory.init({ orgId: "o-7QX4K2-na1" });

export function onSignedIn(member: { id: string; email: string }): void {
  const identity = { uid: member.email }; // expect: ID-001 code
  fullstory.FullStory("setIdentity", identity);
}
