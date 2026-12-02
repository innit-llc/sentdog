# Fixtures

Inputs to the scanner, never tests. The layout and the expectation markers are defined in
`test/harness/fixtures.ts` and summarised in `ARCHITECTURE.md`. Every fixture is written from scratch.
Do not put paths here that the repository's `.gitignore` ignores (`node_modules/`, `dist/`, `.env`,
`*.local`): they would not be committed. Build such trees in a temporary directory inside the test.

No fixture holds a realistic secret key (a value with a vendor's real key format). Where a fixture needs
one, it writes a synthetic key marker in its place (`syntheticKeyMarker` in `test/harness/secret-values.ts`);
the copy that is scanned gets a made-up value of the knowledge base's shape there, on the same line.
