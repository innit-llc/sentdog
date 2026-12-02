import * as Sentry from "@sentry/nextjs";

export async function AccountSync() {
  const account = { id: "a1", email: String(globalThis.accountEmail) };
  Sentry.setUser({
    id: account.id,
    email: account.email, // expect: ID-002 unresolved
  });
  return null;
}
