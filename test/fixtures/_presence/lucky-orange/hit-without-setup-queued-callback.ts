export function whenVisitorReady(): void {
  window.LOQ = window.LOQ || [];
  window.LOQ.push(["ready", (LO: { $internal: { ready: (what: string) => Promise<void> } }) => LO.$internal.ready("visitor")]);
}
