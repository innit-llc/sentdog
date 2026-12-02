// A local helper that happens to be named ym: it formats a year and month, and is no product's global.
function ym(year, unit, label) {
  return `${year}-${unit}-${label}`;
}

export const stamp = ym(2026, "reachGoal", "12");
