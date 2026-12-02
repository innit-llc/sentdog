import Hotjar from "@hotjar/browser";

Hotjar.init(4821937, 6);

export function onProfile(user: { id: string; plan: string }): void {
  Hotjar.identify(user.id, { plan: user.plan });
}
