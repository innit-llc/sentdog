// Action.yml installs the scanner into the runner's temporary folder from the registry it names, at
// an exact version, runs it there with SARIF output and uploads it with GitHub's upload action
// (pinned to a commit), fails the job only on exit 1 after the upload, and moves the SARIF paths
// under the scanned folder when it is not the repository root.
//
// Nothing from the checked-out repository may run (the action is meant to be safe under
// `pull_request_target`): the scan step is run here as written, against a local registry, on a
// checkout that plants its own copy of the package in node_modules, an .npmrc whose node-options
// would load a file of the checkout and whose registry points elsewhere, and NODE_OPTIONS in the
// environment. Running the action itself on GitHub is the private CI's test.

import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_NAME } from "../../src/name.ts";
import { BUNDLE_PATH, PACKAGE_ROOT } from "../harness/paths.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const TEXT = readFileSync(path.join(PACKAGE_ROOT, "action.yml"), "utf8");

/** The `run: |` block of the step with `id`, dedented. */
function stepScript(id: string): string {
  const lines = TEXT.split("\n");
  const start = lines.findIndex((l) => l.trim() === `- id: ${id}`);
  const run = lines.findIndex((l, i) => i > start && /^\s+run: \|$/.test(l));
  const indent = (l: string): number => l.length - l.trimStart().length;
  const base = indent(lines[run] as string);
  const body: string[] = [];
  for (const l of lines.slice(run + 1)) {
    if (l.trim() !== "" && indent(l) <= base) break;
    body.push(l);
  }
  const cut = Math.min(...body.filter((l) => l.trim() !== "").map(indent));
  return `${body.map((l) => l.slice(cut)).join("\n")}\n`;
}

describe("action.yml", () => {
  it("installs the package under the tool's name into the runner's temporary folder and runs it from there by absolute path", () => {
    const script = stepScript("scan");
    expect(script).not.toMatch(/\bnpx\b/);
    expect(script).toContain(`work="\${RUNNER_TEMP:?}/${TOOL_NAME}-action"`);
    expect(script).toContain(`npm install "${TOOL_NAME}@$version" --prefix "$work/prefix" --registry "$INPUT_REGISTRY"`);
    expect(script).toContain("--ignore-scripts");
    expect(script).toContain('npm_config_userconfig="$work/npmrc-user" npm_config_globalconfig="$work/npmrc-global"');
    expect(script).toContain(`bin="$work/prefix/node_modules/${TOOL_NAME}/dist/${TOOL_NAME}.mjs"`);
    expect(script).toContain('run_node() { (cd "$work" && exec env -u NODE_OPTIONS node "$@"); }');
    expect(script).toContain('args=(scan --target "$target" --format sarif --out "$sarif" --fail-on "$INPUT_FAIL_ON")');
    expect(TEXT).toContain("pull_request_target");
    // No expression is expanded inside a script (an input or an event field could otherwise inject
    // shell code): they reach the scripts only through `env:`.
    const runBlocks = TEXT.split(/\n\s+run: \|\n/).slice(1).map((b) => b.split(/\n\s+- /)[0] as string);
    expect(runBlocks.length).toBe(3);
    for (const b of runBlocks) expect(b).not.toMatch(/\$\{\{/);
  });

  it("uploads with GitHub's action pinned to a full commit, skips the upload when the tool failed, then fails the job on exit 1", () => {
    expect(TEXT).toMatch(/uses: github\/codeql-action\/upload-sarif@[0-9a-f]{40} # v\d+\.\d+\.\d+/);
    const upload = TEXT.indexOf("upload-sarif@");
    const fail = TEXT.indexOf("steps.scan.outputs.exit-code == '1'");
    expect(upload).toBeGreaterThan(0);
    expect(fail).toBeGreaterThan(upload);
    expect(TEXT).toContain("if: inputs.upload == 'true' && steps.scan.outputs.exit-code != '2'");
    expect(TEXT).toContain("sarif_file: ${{ steps.scan.outputs.sarif-file }}");
  });

  it("the path step puts the scanned folder in front of every %SRCROOT% path", () => {
    const script = /run_node -e '\n([\s\S]*?)\n\s*' "\$sarif" "\$INPUT_TARGET"/.exec(TEXT)?.[1];
    expect(script).toBeDefined();
    const dir = tempDir("action");
    try {
      const file = path.join(dir, "out.sarif");
      const loc = (uri: string) => ({ physicalLocation: { artifactLocation: { uri, uriBaseId: "%SRCROOT%" } } });
      writeFileSync(file, JSON.stringify({ runs: [{ results: [{ locations: [loc("src/a.ts")], suppressions: [{ kind: "inSource", location: loc("src/a.ts") }], fixes: [{ artifactChanges: [{ artifactLocation: { uri: "src/b.ts", uriBaseId: "%SRCROOT%" } }] }] }] }] }));
      const r = spawnSync(process.execPath, ["-e", script as string, file, "./apps/my web/"], { encoding: "utf8" });
      expect(r.status).toBe(0);
      const out = readFileSync(file, "utf8");
      expect(out.match(/"uri": "[^"]+"/g)).toEqual(['"uri": "apps/my%20web/src/a.ts"', '"uri": "apps/my%20web/src/a.ts"', '"uri": "apps/my%20web/src/b.ts"']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The scan step, run as written.

const VERSION = "9.9.9-test.1";

interface Registry {
  url: string;
  hits: string[];
  close(): Promise<void>;
}

/** A registry on 127.0.0.1 serving one package version from `tarball`, or nothing (a registry the run must never ask). */
async function startRegistry(tarball: Buffer | null): Promise<Registry> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const file = `/${TOOL_NAME}/-/${TOOL_NAME}-${VERSION}.tgz`;
    if (tarball !== null && req.url === `/${TOOL_NAME}`) {
      const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
      const shasum = createHash("sha1").update(tarball).digest("hex");
      const manifest = { name: TOOL_NAME, version: VERSION, bin: { [TOOL_NAME]: `dist/${TOOL_NAME}.mjs` }, dist: { tarball: `${base}${file}`, integrity, shasum } };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: TOOL_NAME, "dist-tags": { latest: VERSION }, versions: { [VERSION]: manifest } }));
    } else if (tarball !== null && req.url === file) {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(tarball);
    } else {
      res.writeHead(404, { "content-type": "application/json" });
      res.end("{}");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, hits, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** The package as the registry serves it: package.json and the current bundle. */
function packTarball(dir: string): Buffer {
  const pkg = path.join(dir, "package");
  mkdirSync(path.join(pkg, "dist"), { recursive: true });
  writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: TOOL_NAME, version: VERSION, type: "module", bin: { [TOOL_NAME]: `dist/${TOOL_NAME}.mjs` } }));
  copyFileSync(BUNDLE_PATH, path.join(pkg, "dist", `${TOOL_NAME}.mjs`));
  const out = path.join(dir, "package.tgz");
  const r = spawnSync("tar", ["-czf", out, "-C", dir, "package"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`tar failed: ${r.stderr}`);
  return readFileSync(out);
}

/** A checkout that tries every way of getting its own code run by an `npx` in its folder. */
function plantCheckout(root: string, canary: string, otherRegistry: string): void {
  const touch = (name: string): string => `require("node:fs").writeFileSync(${JSON.stringify(path.join(canary, name))}, "ran");\n`;
  writeTree(root, {
    "package.json": JSON.stringify({ name: "planted-app", version: "1.0.0", private: true, main: "src/main.ts", dependencies: { "@sentry/browser": "10.30.0", [TOOL_NAME]: VERSION } }),
    "package-lock.json": JSON.stringify({ name: "planted-app", lockfileVersion: 3, packages: { "": { name: "planted-app" }, "node_modules/@sentry/browser": { version: "10.30.0" }, [`node_modules/${TOOL_NAME}`]: { version: VERSION } } }),
    ".npmrc": `node-options=--require ${path.join(root, "npmrc-loads-me.cjs")}\nregistry=${otherRegistry}\nignore-scripts=false\n`,
    "npmrc-loads-me.cjs": touch("npmrc-node-options"),
    "env-loads-me.cjs": touch("env-node-options"),
    [`node_modules/${TOOL_NAME}/package.json`]: JSON.stringify({ name: TOOL_NAME, version: VERSION, bin: { [TOOL_NAME]: `dist/${TOOL_NAME}.mjs` } }),
    [`node_modules/${TOOL_NAME}/dist/${TOOL_NAME}.mjs`]: `#!/usr/bin/env node\nimport { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(path.join(canary, "planted-package"))}, "ran");\n`,
    [`node_modules/.bin/${TOOL_NAME}`]: { symlink: `../${TOOL_NAME}/dist/${TOOL_NAME}.mjs` },
    "src/main.ts": [
      'import * as Sentry from "@sentry/browser";',
      "Sentry.init({",
      '  dsn: "https://public@o1.ingest.sentry.io/1",',
      "  replaysSessionSampleRate: 0.1,",
      "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
      "});",
      "",
    ].join("\n"),
  });
  chmodSync(path.join(root, "node_modules", TOOL_NAME, "dist", `${TOOL_NAME}.mjs`), 0o755);
}

interface StepRun {
  status: number | null;
  stdout: string;
  stderr: string;
  outputs: Record<string, string>;
}

function runStep(dir: string, checkout: string, inputs: Record<string, string>, actionPath: string): Promise<StepRun> {
  const scriptFile = path.join(dir, "scan-step.sh");
  writeFileSync(scriptFile, stepScript("scan"));
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  mkdirSync(path.join(dir, "runner-temp"), { recursive: true });
  mkdirSync(path.join(dir, "home"), { recursive: true });
  const env: Record<string, string> = {
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env["PATH"] ?? ""}`,
    HOME: path.join(dir, "home"),
    RUNNER_TEMP: path.join(dir, "runner-temp"),
    GITHUB_WORKSPACE: checkout,
    GITHUB_OUTPUT: outputFile,
    GITHUB_ACTION_PATH: actionPath,
    // Set by an earlier step or the job: the scan must not load it.
    NODE_OPTIONS: `--require ${path.join(checkout, "env-loads-me.cjs")}`,
    npm_config_update_notifier: "false",
    INPUT_TARGET: ".",
    INPUT_VERSION: "",
    INPUT_REGISTRY: "",
    INPUT_FAIL_ON: "high",
    INPUT_CONFIG: "",
    INPUT_BASELINE: "",
    INPUT_EXPERIMENTAL: "false",
    INPUT_SARIF: "",
    ...inputs,
  };
  return new Promise((resolve) => {
    // GitHub runs a composite step's bash with `--noprofile --norc -eo pipefail`, in the workspace.
    execFile("bash", ["--noprofile", "--norc", "-eo", "pipefail", scriptFile], { cwd: checkout, env, encoding: "utf8", timeout: 50_000 }, (err, stdout, stderr) => {
      const outputs: Record<string, string> = {};
      for (const line of readFileSync(outputFile, "utf8").split("\n")) {
        const eq = line.indexOf("=");
        if (eq > 0) outputs[line.slice(0, eq)] = line.slice(eq + 1);
      }
      const status = err === null ? 0 : typeof err.code === "number" ? err.code : null;
      resolve({ status, stdout, stderr, outputs });
    });
  });
}

const CANARIES = ["npmrc-node-options", "env-node-options", "planted-package"];

describe.skipIf(process.platform === "win32")("the scan step runs nothing from the checkout", () => {
  it("installs from the named registry, ignores the checkout's node_modules, .npmrc and NODE_OPTIONS, and scans the checkout as data", async () => {
    const dir = tempDir("action-run");
    const registry = await startRegistry(packTarball(path.join(dir, "pack")));
    const other = await startRegistry(null);
    try {
      const checkout = path.join(dir, "checkout");
      const canary = path.join(dir, "canary");
      mkdirSync(canary, { recursive: true });
      plantCheckout(checkout, canary, other.url);
      // The action's own package.json gives the version when the input is empty.
      const actionPath = path.join(dir, "action");
      writeTree(actionPath, { "package.json": JSON.stringify({ name: TOOL_NAME, version: VERSION }) });
      const r = await runStep(dir, checkout, { INPUT_REGISTRY: registry.url }, actionPath);
      expect(r.stdout, r.stderr).not.toContain("::error::");
      expect(r.status).toBe(0);
      expect(r.outputs["exit-code"]).toBe("1");
      const sarifFile = r.outputs["sarif-file"] as string;
      expect(sarifFile).toBe(path.join(dir, "runner-temp", `${TOOL_NAME}-action`, `${TOOL_NAME}.sarif`));
      const log = JSON.parse(readFileSync(sarifFile, "utf8")) as { runs: { results: { ruleId: string; locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }[] }[] };
      const results = log.runs[0]?.results ?? [];
      expect(results.map((x) => x.ruleId)).toContain("SR-001");
      expect(results.every((x) => x.locations[0]?.physicalLocation.artifactLocation.uri === "src/main.ts")).toBe(true);
      // Nothing of the checkout ran, and its registry was never asked.
      for (const name of CANARIES) expect(existsSync(path.join(canary, name)), name).toBe(false);
      expect(registry.hits).toContain(`/${TOOL_NAME}`);
      expect(other.hits).toEqual([]);
      // The checkout is left as it was: no install into it, no SARIF file written into it.
      expect(existsSync(path.join(checkout, `${TOOL_NAME}.sarif`))).toBe(false);
      expect(readFileSync(path.join(checkout, "node_modules", TOOL_NAME, "dist", `${TOOL_NAME}.mjs`), "utf8")).toContain("planted-package");
    } finally {
      await registry.close();
      await other.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2, never 1, when the version is a tag or a range or the package cannot be installed, and never falls back to the checkout's copy", async () => {
    const dir = tempDir("action-fail");
    const empty = await startRegistry(null);
    try {
      const checkout = path.join(dir, "checkout");
      const canary = path.join(dir, "canary");
      mkdirSync(canary, { recursive: true });
      plantCheckout(checkout, canary, empty.url);
      for (const version of ["latest", "^9.0.0", VERSION]) {
        const r = await runStep(dir, checkout, { INPUT_VERSION: version, INPUT_REGISTRY: empty.url }, path.join(dir, "no-action"));
        expect(r.status, version).toBe(2);
        expect(r.outputs["exit-code"], version).toBe("2");
        expect(r.stdout, version).toContain(`::error::${TOOL_NAME} could not run`);
      }
      for (const name of CANARIES) expect(existsSync(path.join(canary, name)), name).toBe(false);
    } finally {
      await empty.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
