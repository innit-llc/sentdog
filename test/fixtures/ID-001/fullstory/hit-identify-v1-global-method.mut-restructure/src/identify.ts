export function onSignedIn(person: { email: string }): void {
  const uid = person.email; // expect: ID-001 unresolved
  window.FS.identify(uid);
}
