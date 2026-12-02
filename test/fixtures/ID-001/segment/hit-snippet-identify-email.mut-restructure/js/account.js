var tracker = window.analytics;
function onSignedIn(account) {
  const { email } = account;
  tracker.identify(email); // expect: ID-001 code
}
window.onSignedIn = onSignedIn;
