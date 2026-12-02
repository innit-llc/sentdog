export function onReturning(person: { email: string }): void {
  window.LO.visitor?.identify(
    person.email, // expect: ID-001 unresolved
  );
}
