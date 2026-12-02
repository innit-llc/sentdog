export function rememberMember(member: { id: string; email: string }) {
  (window._paq = window._paq || []).push([
    "setUserId",
    member.email, // expect: ID-001 unresolved
  ]);
}
