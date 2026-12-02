import { FullStory, init } from "@fullstory/browser";

init({ orgId: "o-7QX4K2-na1" });

export async function afterSignUp(customer: { id: string; email: string }): Promise<void> {
  await FullStory("setIdentityAsync", { uid: customer.email }); // expect: ID-001 code
}
