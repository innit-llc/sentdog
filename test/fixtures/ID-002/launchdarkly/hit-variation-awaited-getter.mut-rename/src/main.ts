import { featureClient } from "./flags";

export async function betaFor(member: { id: string; email: string }) {
  const flags = await featureClient();
  return flags.variation("beta-dashboard", { kind: "user", key: member.id, email: member.email }, false); // expect: ID-002 unresolved
}
