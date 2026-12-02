import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function onSignedIn(user: { id: string; email: string }): void {
  Clarity.identify(user.id, undefined, undefined, `member ${user.id}`);
}
