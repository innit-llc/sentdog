export function onSignedIn(person: { email: string }): void {
  window.FS.identify(
    person.email, // expect: ID-001 unresolved
  );
}
