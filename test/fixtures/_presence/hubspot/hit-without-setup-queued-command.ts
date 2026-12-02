export function onRouteChange(path: string): void {
  window._hsq = window._hsq || [];
  window._hsq.push(["setPath", path]);
  window._hsq.push(["trackPageView"]);
}
