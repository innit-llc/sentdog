export function afterSignIn(account) {
  window.hj("identify", account.ref, { plan: account.plan });
}
