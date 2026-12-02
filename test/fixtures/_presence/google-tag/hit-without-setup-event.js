// The Google tag is loaded by a tag manager container; the app only reports a sign-up to it.
export function signedUp(method) {
  gtag("event", "sign_up", { method });
}
