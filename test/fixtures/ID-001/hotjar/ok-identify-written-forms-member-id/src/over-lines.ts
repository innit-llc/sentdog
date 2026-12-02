export function afterSignIn(account: { id: string; plan: string }): void {
  window.hj(
    "identify",
    account.id,
    { plan: account.plan },
  );
}
