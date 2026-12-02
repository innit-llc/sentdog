function onSignedIn(account) {
  analytics.identify(
    account.email, // expect: ID-001 code
    {
      plan: account.plan,
    },
  );
}
window.onSignedIn = onSignedIn;
