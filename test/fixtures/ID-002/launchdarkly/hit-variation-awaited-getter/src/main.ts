import { flagClient } from "./flags";

export async function showBeta(account: { id: string; email: string }) {
  const ld = await flagClient();
  return ld.variation("beta-dashboard", { kind: "user", key: account.id, email: account.email }, false); // expect: ID-002 unresolved
}
