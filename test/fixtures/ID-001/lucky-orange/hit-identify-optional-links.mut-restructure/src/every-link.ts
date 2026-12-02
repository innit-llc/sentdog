export function onVisitorKnown(person: { email: string }): void {
  const address = person.email; // expect: ID-001 unresolved
  window.LO?.visitor?.identify(address);
}
