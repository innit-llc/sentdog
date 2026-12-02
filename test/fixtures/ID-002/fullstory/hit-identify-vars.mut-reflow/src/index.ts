import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function onProfile(user: { id: string; email: string }): void {
  FullStory.identify(user.id, {
    email: user.email, // expect: ID-002 code
  });
}
