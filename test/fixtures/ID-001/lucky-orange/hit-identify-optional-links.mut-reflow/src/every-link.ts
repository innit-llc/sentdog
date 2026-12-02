export function onVisitorKnown(person: { email: string }): void {
  window.LO
    ?.visitor
    ?.identify(
      person.email, // expect: ID-001 unresolved
    );
}
