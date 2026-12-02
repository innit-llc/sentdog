export function whenAllowed(run: () => void): void {
  window.addEventListener("consent-granted", run, { once: true });
}
