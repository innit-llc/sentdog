export function afterSignIn(account) {
  window.FS("setIdentity", { uid: account.ref });
}
