// The counter is loaded by a tag manager; the page only records a goal.
export function onSignupFinished() {
  ym(10000001, "reachGoal", "signup-finished");
}
