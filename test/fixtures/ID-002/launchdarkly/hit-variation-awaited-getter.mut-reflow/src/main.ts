import { flagClient } from "./flags";
export const showBeta = async (account: { id: string; email: string }) => (await flagClient()).variation("beta-dashboard", { kind: "user", key: account.id, email: account.email }, false); // expect: ID-002 unresolved
