export const markReader = (reader: { email: string }): void => {
  window["hj"]?.("identify", reader.email); // expect: ID-001 unresolved
};
