import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function onSignedIn(member: { id: string; email: string }): void {
  FullStory("setIdentity", {
    uid: member.id,
    properties: {
      email: member.email, // expect: ID-002 code
    },
  });
}
