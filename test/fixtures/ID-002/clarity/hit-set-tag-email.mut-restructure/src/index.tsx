import Clarity from "@microsoft/clarity";

Clarity.init("k2m9x4q7ab");

const EMAIL_TAG = "email"; // expect: ID-002 unresolved

export function onSignedIn(user: { id: string; email: string }): void {
  Clarity.setTag(EMAIL_TAG, user.email);
}
