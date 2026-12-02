import { setUser } from "@sentry/nextjs";

function reportAccount(account: { id: string; email: string }) {
  setUser({ id: account.id, email: account.email }); // expect: ID-002 unresolved
}

export async function AccountSync() {
  reportAccount({ id: "a1", email: String(globalThis.accountEmail) });
  return null;
}
