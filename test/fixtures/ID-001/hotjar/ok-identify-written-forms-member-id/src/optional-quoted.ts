export const tagVisitor = (account: { id: string }): void => {
  window["hj"]?.("identify", account.id);
};
