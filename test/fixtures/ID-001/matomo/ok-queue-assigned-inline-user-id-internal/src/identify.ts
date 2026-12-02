export function rememberMember(member: { id: string; email: string }) {
  (window._paq = window._paq || []).push(["setUserId", member.id]);
  (window._paq ??= []).push(["trackEvent", "account", "signed-in"]);
}
