import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function onSignedIn(user: { id: string; plan: string }): void {
  Clarity.setTag("plan", user.plan);
}
