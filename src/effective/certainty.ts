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

/**
 * Whether a finding of this certainty can stop CI. "remote" (a project setting fetched with
 * --resolve-remote) can: it is the project's value at the time it was fetched, and it is shown with
 * that time.
 */
export function canFailCi(certainty: Certainty): boolean {
  return certainty === "code" || certainty === "sdk-default" || certainty === "remote";
}

/** A declared project value counts as strong as code, and a fetched one ("remote") as a declared one. */
export function asStrongAsCode(certainty: Certainty): boolean {
  return certainty === "code" || certainty === "remote";
}
