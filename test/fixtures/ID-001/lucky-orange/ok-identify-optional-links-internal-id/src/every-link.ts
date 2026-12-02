export function onVisitorKnown(person: { id: string }): void {
  window.LO?.visitor?.identify(person.id);
}
