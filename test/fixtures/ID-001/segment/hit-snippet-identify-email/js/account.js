function onSignedIn(account) {
  analytics.identify(account.email, { plan: account.plan }); // expect: ID-001 code
}
window.onSignedIn = onSignedIn;
