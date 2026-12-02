// Bun.lock (text, JSON with trailing commas) is read; bun.lockb (binary) is reported as not read
// and the version falls back to the package.json range.

import { afterAll, describe, expect, it } from "vitest";
import { lockfileDetail } from "../../src/version/lockfile.ts";
import { resolvePackageVersion } from "../../src/version/version.ts";
import { json, lines, removeTargets, rows, target } from "./helpers.ts";

afterAll(removeTargets);

describe("bun.lock", () => {
  const t = target({
    "package.json": json({ name: "mono", private: true, workspaces: ["apps/*"], devDependencies: { "example-tool": "^1.0.0" } }),
    "apps/web/package.json": json({ name: "web", dependencies: { "example-sdk": "^2.0.0", "example-sdk-react": "^2.0.0" } }),
    "apps/admin/package.json": json({ name: "admin", dependencies: { "example-sdk": "^1.0.0" } }),
    "apps/admin/src/main.ts": "",
    "apps/web/src/main.ts": "",
    "bun.lock": lines(
      "{",
      '  "lockfileVersion": 1,',
      '  "workspaces": {',
      '    "": {',
      '      "name": "mono",',
      '      "devDependencies": {',
      '        "example-tool": "^1.0.0",',
      "      },",
      "    },",
      '    "apps/admin": {',
      '      "name": "admin",',
      '      "dependencies": {',
      '        "example-sdk": "^1.0.0",',
      "      },",
      "    },",
      '    "apps/web": {',
      '      "name": "web",',
      '      "dependencies": {',
      '        "example-sdk": "^2.0.0",',
      '        "example-sdk-react": "^2.0.0",',
      "      },",
      "    },",
      "  },",
      '  "packages": {',
      '    "admin": ["admin@workspace:apps/admin"],',
      "",
      '    "example-core": ["example-core@2.5.1", "", {}, "sha512-AAAA"],',
      "",
      '    "example-sdk": ["example-sdk@2.5.1", "", { "dependencies": { "example-core": "2.5.1" } }, "sha512-BBBB"],',
      "",
      '    "example-sdk-react": ["example-sdk-react@2.5.1", "", { "dependencies": { "example-sdk": "2.5.1" }, "peerDependencies": { "react": "*" } }, "sha512-CCCC"],',
      "",
      '    "example-tool": ["example-tool@1.2.0", "", {}, "sha512-DDDD"],',
      "",
      '    "web": ["web@workspace:apps/web"],',
      "",
      '    "admin/example-sdk": ["example-sdk@1.8.0", "", { "dependencies": { "example-core": "1.8.0" } }, "sha512-EEEE"],',
      "",
      '    "admin/example-sdk/example-core": ["example-core@1.8.0", "", {}, "sha512-FFFF"],',
      "  }",
      "}",
    ),
  });
  it("reads workspaces and the per-workspace installs", () => {
    expect(t.index.lockfiles).toEqual([{ dir: "", file: "bun.lock", manager: "bun", formatVersion: "bun-1" }]);
    expect(rows(t.index)).toEqual([
      "|example-tool@1.2.0",
      "apps/admin|example-sdk@1.8.0",
      "apps/web|example-sdk@2.5.1",
      "apps/web|example-sdk-react@2.5.1",
    ]);
  });
  it("resolves dependencies from the nested key first", () => {
    const sdk1 = lockfileDetail(t.index)?.installed.find((n) => n.package === "example-sdk" && n.version === "1.8.0");
    expect(sdk1?.dependencies).toEqual([{ package: "example-core", version: "1.8.0" }]);
    expect(resolvePackageVersion(t.fs, t.index, "apps/admin/src/main.ts", "example-sdk")).toMatchObject({
      version: "1.8.0",
      source: { kind: "lockfile", manager: "bun", formatVersion: "bun-1", line: 37 },
    });
  });
  it("a bun.lock version other than 1 is not read", () => {
    const u = target({ "bun.lock": lines("{", '  "lockfileVersion": 0,', '  "packages": {},', "}") });
    expect(u.index.problems[0]).toMatchObject({ file: "bun.lock", reason: "unsupported-language" });
  });
});

describe("bun.lockb", () => {
  // A few bytes that are not UTF-8 text, as a binary lockfile is.
  const binary = Uint8Array.from([0x23, 0x21, 0x2f, 0x75, 0x73, 0x72, 0x0a, 0x00, 0xff, 0xfe, 0x01, 0x02, 0x80, 0x00]);
  const t = target(
    {
      "package.json": json({ name: "app", dependencies: { "example-sdk": "^2.0.0", "example-pinned": "3.1.4" } }),
      "src/main.ts": "",
    },
    { "bun.lockb": binary },
  );
  it("is listed as not read, with the reason", () => {
    expect(t.index.lockfiles).toEqual([]);
    expect(t.index.problems).toEqual([
      {
        file: "bun.lockb",
        reason: "unsupported-language",
        detail: "bun.lockb is a binary lockfile and is not read; versions come from the package.json range",
        line: null,
        column: null,
      },
    ]);
  });
  it("gives only the range, naming the unread lockfile", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/main.ts", "example-sdk")).toEqual({
      package: "example-sdk",
      version: null,
      range: "^2.0.0",
      source: { kind: "range", packageJson: "package.json", range: "^2.0.0", unreadLockfile: "bun.lockb" },
    });
  });
  it("an exact pin still names its version", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/main.ts", "example-pinned")).toMatchObject({ version: "3.1.4", source: { kind: "range" } });
  });
});
