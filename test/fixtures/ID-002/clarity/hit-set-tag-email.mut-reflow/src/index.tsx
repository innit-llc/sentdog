import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function onSignedIn(user: { id: string; email: string }): void {
  Clarity.setTag(
    "email", // expect: ID-002 unresolved
    user.email,
  );
}
