import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export function afterAccountLoad(person: { key: string; email: string }): void {
  FullStory.identify(person.key, { email: person.email }); // expect: ID-002 code
}
