import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function onSignedIn(user: { id: string; email: string }): void {
  // The custom id is hashed by the SDK; the friendly name is sent as written.
  Clarity.identify(user.id, undefined, undefined, user.email); // expect: ID-001 code
}
