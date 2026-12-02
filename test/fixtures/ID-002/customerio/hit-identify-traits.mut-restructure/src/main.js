import { cio } from "./cio.js";
export function afterSignup(member) {
  const traits = { name: member.fullName, plan: member.plan }; // expect: ID-002 code
  cio.identify(traits);
}
