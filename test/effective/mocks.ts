// The vi.mock factories the tests of the later stages use for the stubbed earlier stages.

export async function lookupMock(orig: () => Promise<object>): Promise<object> {
  const f = await import("./fakes.ts");
  return { ...(await orig()), vendorOf: f.vendorOf, optionsForConcern: f.optionsForConcern, lookupDefault: f.lookupDefault };
}

export async function semverMock(orig: () => Promise<object>): Promise<object> {
  const f = await import("./fakes.ts");
  return { ...(await orig()), satisfies: f.satisfies, compareVersions: f.compareVersions, parseVersion: f.parseVersion };
}

export async function resolveMock(orig: () => Promise<object>): Promise<object> {
  const f = await import("./fakes.ts");
  return { ...(await orig()), resolveImportPath: f.resolveImportPath };
}

export async function versionMock(orig: () => Promise<object>): Promise<object> {
  const f = await import("./fakes.ts");
  return { ...(await orig()), resolvePackageVersion: f.resolvePackageVersion };
}

export async function lockfileMock(orig: () => Promise<object>): Promise<object> {
  const f = await import("./fakes.ts");
  return { ...(await orig()), buildLockfileIndex: f.buildLockfileIndex };
}
