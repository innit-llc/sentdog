export function onReturning(person: { id: string }): void {
  window.LO.visitor?.identify(person.id);
}
