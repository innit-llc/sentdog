export function onSignedIn(member: { email: string }): void {
  const { hj } = (
    typeof window !== "undefined"
      ? window
      : {}
  ) as any;
  hj?.(
    "identify",
    member.email, // expect: ID-001 unresolved
  );
}
