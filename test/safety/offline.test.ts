// No network access during a scan unless --resolve-remote is on, and the same result with the network cut.
//
// Three layers: (1) the bundle's syntax tree imports no network module and calls no network global;
// (2) a run under the audit guard records no network attempt; (3) on Linux, a run inside a network
// namespace with no interfaces gives the same bytes as a normal run. Each detector is first shown
// to fire on a planted network call.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_IMPORTS, auditBundleSource, metafileImports } from "../harness/bundle-audit.ts";
import { BUNDLE_PATH, META_PATH } from "../harness/paths.ts";
import { canUseNetns, runNode } from "../harness/run-bundle.ts";
import { SAMPLE_TARGET, tempDir, writeTree } from "../harness/tree.ts";

describe("the static audit catches what it is meant to catch", () => {
  it("flags every forbidden construct in a deliberately bad module", () => {
    const bad = [
      'import http from "node:http";',
      'export * from "node:net";',
      'const m = await import("node:dns");',
      'const c = require("node:child_process");',
      'fetch("https://example.invalid");',
      'globalThis.fetch("https://example.invalid");',
      'new WebSocket("wss://example.invalid");',
      'eval("1");',
      'new Function("return 1");',
      "process.binding('fs');",
      'import { createRequire } from "node:module";',
    ].join("\n");
    const codes = auditBundleSource(bad).map((f) => `${f.code}:${f.detail}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        "import-not-allowed:node:http",
        "import-not-allowed:node:net",
        "dynamic-import:import()",
        "require-call:require()",
        "network-global:fetch",
        "network-global:globalThis.fetch",
        "network-global:WebSocket",
        "eval:eval()",
        "eval:Function()",
        "process-binding:process.binding",
        "import-not-allowed:node:module",
        "create-require:createRequire",
      ]),
    );
  });

  it("does not flag strings or unrelated names that mention the same words", () => {
    const good = [
      'import { readFileSync } from "node:fs";',
      'const note = "call fetch(url) or require(x) or import(y)";',
      "const api = { fetchData() { return 1; } };",
      "api.fetchData();",
      "const evaluate = (x) => x;",
      "evaluate(note);",
    ].join("\n");
    expect(auditBundleSource(good)).toEqual([]);
  });
});

describe("the bundle cannot reach the network", () => {
  it("imports only the allowed built-in modules (esbuild metafile)", () => {
    const meta = JSON.parse(readFileSync(META_PATH, "utf8"));
    const imports = metafileImports(meta);
    expect(imports.filter((p) => !ALLOWED_IMPORTS.has(p))).toEqual([]);
  });

  it("has no network import, and one network call: the global fetch of --resolve-remote (src/remote/fetch.ts)", () => {
    const findings = auditBundleSource(readFileSync(BUNDLE_PATH, "utf8"));
    expect(findings.filter((f) => f.code === "import-not-allowed" || f.code === "dynamic-import")).toEqual([]);
    // The one call is made only when the feature is on; the runs below and test/remote show none when it is off.
    expect(findings.filter((f) => f.code === "network-global").map((f) => f.detail)).toEqual(["globalThis.fetch"]);
  });

  it("the audit guard records a deliberate network attempt (detector self-test)", () => {
    const dir = tempDir("probe-net");
    const probe = path.join(dir, "probe.mjs");
    writeFileSync(
      probe,
      [
        'import net from "node:net";',
        'import dns from "node:dns";',
        'import http from "node:http";',
        'try { await fetch("http://127.0.0.1:9/"); } catch {}',
        'try { net.connect(9, "127.0.0.1"); } catch {}',
        'try { dns.lookup("localhost", () => {}); } catch {}',
        'try { http.get("http://127.0.0.1:9/"); } catch {}',
      ].join("\n"),
    );
    const run = runNode([], { cwd: dir, script: probe });
    expect(run.audit?.network).toEqual(["fetch", "net.connect", "dns.lookup", "http.get"]);
  });

  for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"], ["scan"]]) {
    it(`records no network attempt during \`${command.join(" ")}\``, () => {
      const target = tempDir("target-net");
      writeTree(target, SAMPLE_TARGET);
      const run = runNode([...command, "--target", "."], { cwd: target });
      expect(run.audit?.network).toEqual([]);
      expect([0, 1, 2]).toContain(run.status);
    });
  }

  it("gives the same output inside a network namespace with no interfaces", (ctx) => {
    if (!canUseNetns()) {
      if (process.env["REQUIRE_NETNS"] === "1") throw new Error("unshare -rn is not available but REQUIRE_NETNS=1");
      ctx.skip("unshare -rn is not available on this machine (CI sets REQUIRE_NETNS=1)");
    }
    const target = tempDir("target-netns");
    writeTree(target, SAMPLE_TARGET);
    for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"], ["scan"]]) {
      const normal = runNode([...command, "--target", "."], { cwd: target, audit: false });
      const cut = runNode([...command, "--target", "."], { cwd: target, audit: false, netns: true });
      expect({ status: cut.status, stdout: cut.stdout, stderr: cut.stderr }).toEqual({
        status: normal.status,
        stdout: normal.stdout,
        stderr: normal.stderr,
      });
    }
  });
});
