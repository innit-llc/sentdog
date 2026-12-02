import { Dub } from "dub";
const dub = new Dub({ token: process.env.DUB_API_KEY });
export async function recordSignup(clickId: string, user: { id: string; email: string }) {
  const lead = { clickId, eventName: "Sign up", customerExternalId: user.id, customerEmail: user.email }; // expect: ID-002 code
  await dub.track.lead(lead);
}
