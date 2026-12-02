export function rememberVisitor(account: { id: string }): void {
  window["hj"]("identify", account.id, { tier: "trial" });
}
