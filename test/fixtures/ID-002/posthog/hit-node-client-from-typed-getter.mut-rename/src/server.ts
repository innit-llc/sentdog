import { analyticsSink } from "./analytics";

export function afterRegistration(member: { id: string; email: string }): void {
  const sink = analyticsSink();
  sink?.identify({ distinctId: member.id, properties: { email: member.email } }); // expect: ID-002 unresolved
}
