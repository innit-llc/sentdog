export function onConsent(run: () => void): void {
  window.addEventListener("consent-granted", run, { once: true });
}
