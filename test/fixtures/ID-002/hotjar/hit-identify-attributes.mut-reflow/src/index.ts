import Hotjar from "@hotjar/browser";

Hotjar.init(4821937, 6);

export function onProfile(user: { id: string; email: string }): void {
  Hotjar.identify(user.id, {
    email: user.email, // expect: ID-002 code
  });
}
