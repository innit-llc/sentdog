export function onSignedIn(member: { id: string }): void {
  const { hj } = (typeof window !== "undefined" ? window : {}) as any;
  hj?.("identify", member.id);
}
