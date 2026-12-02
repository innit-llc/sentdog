export function rememberVisitor(account: { email: string }): void {
  window[
    "hj"
  ]("identify", account.email, { tier: "trial" }); // expect: ID-001 unresolved
}
