import { flagClient } from "./flags";

export async function showBeta(account: { id: string; email: string }) {
  const ld = await flagClient();
  const context = { kind: "user", key: account.id, email: account.email }; // expect: ID-002 unresolved
  return ld.variation("beta-dashboard", context, false);
}
