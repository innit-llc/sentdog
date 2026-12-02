import { Dub } from "dub";
const dub = new Dub({ token: process.env.DUB_API_KEY });
export async function recordSignup(clickId: string, user: { id: string; email: string }) {
  await dub.track.lead({
    clickId,
    eventName: "Sign up",
    customerExternalId: user.id,
    customerEmail: user.email, // expect: ID-002 code
  });
}
