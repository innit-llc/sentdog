import * as Monitoring from "@sentry/nextjs";

export async function MemberSync() {
  const member = { id: "a1", email: String(globalThis.accountEmail) };
  Monitoring.setUser({ id: member.id, email: member.email }); // expect: ID-002 code
  return null;
}
