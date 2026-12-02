export function afterLogin(account: { key: string; email: string }) {
  (window._paq = window._paq || []).push(["setUserId", account.email]); // expect: ID-001 unresolved
}
