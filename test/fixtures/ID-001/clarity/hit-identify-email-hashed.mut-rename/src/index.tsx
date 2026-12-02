import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function afterLogin(member: { id: string; email: string }): void {
  Clarity.identify(member.email); // expect: ID-001 code
}
