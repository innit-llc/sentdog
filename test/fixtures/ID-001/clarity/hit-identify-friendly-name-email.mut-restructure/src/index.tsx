import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

export function onSignedIn(user: { id: string; email: string }): void {
  const shownAs = user.email; // expect: ID-001 code
  const page = location.pathname;
  Clarity.identify(user.id, undefined, page, shownAs);
}
