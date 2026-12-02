export const onReturning = (person: { email: string }): void => {
  const address = person.email; // expect: ID-001 unresolved
  if (address !== "") window.LO.visitor?.identify(address);
};
