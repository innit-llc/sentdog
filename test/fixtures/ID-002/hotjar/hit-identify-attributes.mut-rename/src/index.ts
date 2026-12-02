import Hotjar from "@hotjar/browser";

Hotjar.init(4821937, 6);

export function afterLoad(member: { id: string; email: string }): void {
  Hotjar.identify(member.id, { email: member.email }); // expect: ID-002 code
}
