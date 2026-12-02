const { hj } = (typeof window === "undefined" ? {} : window) as any;
export function onSignedIn(member: { email: string }): void {
  const visitor = member.email; // expect: ID-001 unresolved
  if (hj) hj("identify", visitor);
}
