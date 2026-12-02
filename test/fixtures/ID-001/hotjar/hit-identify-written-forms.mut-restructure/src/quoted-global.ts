function visitorOf(account: { email: string }): string {
  return account.email;
}
export function rememberVisitor(account: { email: string }): void {
  const id = account.email; // expect: ID-001 unresolved
  window["hj"]("identify", id, { tier: "trial" });
}
export { visitorOf };
