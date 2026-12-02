export function rememberMember(member: { id: string; email: string }) {
  const queue = (window._paq ||= []);
  const who = member.email; // expect: ID-001 unresolved
  queue.push(["setUserId", who]);
}
