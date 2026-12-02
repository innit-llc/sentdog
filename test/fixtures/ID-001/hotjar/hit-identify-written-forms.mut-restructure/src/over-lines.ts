export function afterSignIn(account: { email: string; plan: string }): void {
  const attributes = { plan: account.plan };
  const visitorId = account.email; // expect: ID-001 unresolved
  window.hj(
    "identify",
    visitorId,
    attributes,
  );
}
