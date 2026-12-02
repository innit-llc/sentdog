import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export async function onSignedIn(member: { id: string; email: string }): Promise<void> {
  await FullStory(
    "setIdentityAsync",
    {
      uid: member.email, // expect: ID-001 code
    },
  );
}
