export function whenSignedUp(member: { email: string }): void {
  window.LO?.visitor?.identify(member.email); // expect: ID-001 unresolved
}
