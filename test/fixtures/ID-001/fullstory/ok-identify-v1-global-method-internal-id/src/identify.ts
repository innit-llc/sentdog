export function onSignedIn(person: { id: string }): void {
  window.FS.identify(person.id);
}
