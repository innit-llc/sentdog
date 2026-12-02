function handleMemberLogin(member) {
  analytics.identify(member.email, { tier: member.tier }); // expect: ID-001 code
}
window.handleMemberLogin = handleMemberLogin;
