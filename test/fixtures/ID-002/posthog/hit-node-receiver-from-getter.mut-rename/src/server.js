import { tracking } from "./tracking.js";
export function afterSignIn(member) {
  tracking()?.identify({ distinctId: member.id, properties: { email: member.email, tier: member.tier } }); // expect: ID-002 code
}
