import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function afterLogin(member: { uid: string; emailAddress: string }, visit: string): void {
  Clarity.identify(member.uid, visit, undefined, member.emailAddress); // expect: ID-001 code
}
