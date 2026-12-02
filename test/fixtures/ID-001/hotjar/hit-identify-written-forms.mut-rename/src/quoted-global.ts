export function noteShopper(shopper: { email: string }): void {
  window["hj"]("identify", shopper.email, { stage: "beta" }); // expect: ID-001 unresolved
}
