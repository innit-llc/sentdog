// The goal call written over several lines.
export function trackDownload(fileName) {
  ym(
    10000003,
    "reachGoal",
    "file-download",
    { fileName },
  );
}
