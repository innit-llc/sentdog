export function tagVisitor(account: { email: string }): void {
  const who = account.email; // expect: ID-001 unresolved
  window["hj"]?.("identify", who);
}
