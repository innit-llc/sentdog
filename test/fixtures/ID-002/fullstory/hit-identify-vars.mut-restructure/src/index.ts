import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

function varsOf(user: { email: string }) {
  return { email: user.email }; // expect: ID-002 code
}

export function onProfile(user: { id: string; email: string }): void {
  FullStory.identify(user.id, varsOf(user));
}
