export function createRecorder() {
  const seen = [];
  return { identify: (event) => seen.push(event), seen };
}
