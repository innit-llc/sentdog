export function afterJoin(subscriber: { email: string }): void {
  const { hj } = (typeof window !== "undefined" ? window : {}) as any;
  hj?.("identify", subscriber.email); // expect: ID-001 unresolved
}
