import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function afterLogin(member: { id: string; email: string }): void {
  Clarity.setTag("email", member.email); // expect: ID-002 unresolved
}
