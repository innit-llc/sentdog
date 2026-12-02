import { cio } from "./cio.js";
export function afterSignup(member) {
  const { email } = member;
  cio.identify(email); // expect: ID-001 code
}
