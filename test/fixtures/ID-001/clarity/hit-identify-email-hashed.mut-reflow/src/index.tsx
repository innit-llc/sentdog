import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function onSignedIn(user: { id: string; email: string }): void {
  Clarity.identify(
    user.email, // expect: ID-001 code
    undefined,
    undefined,
  );
}
