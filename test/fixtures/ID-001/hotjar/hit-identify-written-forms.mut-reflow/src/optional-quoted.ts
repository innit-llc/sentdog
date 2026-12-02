export const tagVisitor = (account: { email: string }): void => {
  window['hj']?.(
    "identify",
    account.email, // expect: ID-001 unresolved
  );
};
