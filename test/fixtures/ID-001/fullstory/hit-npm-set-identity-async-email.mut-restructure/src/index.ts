import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function onSignedIn(member: { id: string; email: string }): Promise<unknown> {
  const identity = { uid: member.email }; // expect: ID-001 code
  return FullStory("setIdentityAsync", identity).then(() => undefined);
}
