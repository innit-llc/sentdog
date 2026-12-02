export function afterLogin(viewer: { email: string }): void {
  window.FS.identify(viewer.email); // expect: ID-001 unresolved
}
