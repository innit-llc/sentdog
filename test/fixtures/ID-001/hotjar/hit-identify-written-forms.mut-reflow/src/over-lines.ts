export function afterSignIn(account: { email: string; plan: string }): void {
  window.hj(
    "identify",
    account.email, // expect: ID-001 unresolved
    {
      plan: account.plan,
    },
  );
}
