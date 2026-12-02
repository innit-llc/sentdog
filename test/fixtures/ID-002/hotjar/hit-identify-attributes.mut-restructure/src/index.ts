import Hotjar from "@hotjar/browser";

Hotjar.init(4821937, 6);

function attributesOf(user: { email: string }) {
  return { email: user.email }; // expect: ID-002 code
}

export function onProfile(user: { id: string; email: string }): void {
  Hotjar.identify(user.id, attributesOf(user));
}
