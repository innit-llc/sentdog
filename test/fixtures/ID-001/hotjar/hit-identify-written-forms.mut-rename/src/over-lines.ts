export function onLoggedIn(customer: { email: string; tier: string }): void {
  window.hj(
    "identify",
    customer.email, // expect: ID-001 unresolved
    { tier: customer.tier },
  );
}
