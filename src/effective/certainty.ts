// Certainty arithmetic.

import { CERTAINTY_ORDER, type Certainty } from "../types.ts";

/** The weakest of the given certainties: a finding is as certain as its weakest part. */
export function weakest(first: Certainty, ...rest: readonly Certainty[]): Certainty {
  let result = first;
  for (const c of rest) {
    if (CERTAINTY_ORDER.indexOf(c) > CERTAINTY_ORDER.indexOf(result)) result = c;
  }
  return result;
}

/** Whether a finding of this certainty can stop CI. */
export function canFailCi(certainty: Certainty): boolean {
  return certainty === "code" || certainty === "sdk-default";
}
