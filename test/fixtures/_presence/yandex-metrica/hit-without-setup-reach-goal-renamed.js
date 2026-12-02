// The same goal sent from a checkout step, under other names.
const COUNTER = 10000002;

export function markCheckoutReached(step) {
  if (step === "payment") ym(COUNTER, "reachGoal", "checkout-payment", { step });
}
