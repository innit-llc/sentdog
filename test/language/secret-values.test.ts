// No tracked file holds a realistic secret key: a value the tool's own secret-key shapes report as a
// key (SH-003) has a vendor's real key format, and secret scanners read it as a leaked key. Fixtures
// and tests write a synthetic key marker instead, which the fixture runner replaces with a made-up
// value of the knowledge base's shape when it copies the fixture to scan it (test/harness/
// secret-values.ts). The export of the public tree refuses the same values. The examples below are
// built at run time, so that this file does not hold what it checks for.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { FIXTURES_ROOT, PACKAGE_ROOT } from "../harness/paths.ts";
import {
  SYNTHETIC_KEYS,
  SYNTHETIC_KEY_MARKER,
  SYNTHETIC_KEY_MARKER_START,
  markersLeftIn,
  materialiseSecrets,
  materialiseSecretsIn,
  realisticSecretValues,
  syntheticKey,
  syntheticKeyMarker,
} from "../harness/secret-values.ts";
import { tempDir } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** What realisticSecretValues reports for a text, as "<line> <vendor> <key name>". */
const found = (text: string): string[] => realisticSecretValues(text, kb).map((v) => `${v.line} ${v.vendor} ${v.keyName}`);

/** A DSN with a public key and a password, as written in a fixture. */
const dsn = (password: string): string => `https://${"3f9a1c7e5b2d4f6a8c0e2b4d6f8a1c3e"}:${password}@o0.ingest.example.io/1`;

describe("realistic secret keys: the checker catches what it is meant to catch", () => {
  it("reports every kind of synthetic key, with its vendor and key name, and never prints the value", () => {
    for (const [kind, spec] of Object.entries(SYNTHETIC_KEYS)) {
      const value = syntheticKey(kind, kb);
      const text = spec.part === "password" ? `const dsn = "${dsn(value)}";\n` : `KEY=${value}\n`;
      expect(found(text), kind).toEqual([`1 ${spec.vendor} ${spec.keyName}`]);
      expect(JSON.stringify(realisticSecretValues(text, kb))).not.toContain(value);
    }
  });

  it("reports a key followed by a suffix in the same literal, and a key after other text on a line", () => {
    expect(found(`const keys = { prod: "${syntheticKey("langfuse_secret", kb)}-prod" };\n`)).toEqual(["1 langfuse secret key"]);
    expect(found(`# a comment\nservices: { env: "X=${syntheticKey("posthog_personal", kb)}" }\n`)).toEqual(["2 posthog personal API key"]);
  });

  it("passes fillers, values without the issued shape, public keys, markers and a DSN without a secret password", () => {
    const x = (n: number): string => "x".repeat(n);
    const texts = [
      `KEY=phx_${x(43)}`,
      "KEY=phx_ShortPersonalKey0123",
      `KEY=sk-helicone-${x(7)}-${x(7)}-${x(7)}-${x(7)}-v2`,
      `KEY=lsv2_pt_${x(32)}_${x(10)}`,
      "KEY=dvc_server_xxxxxxxxxxxxxxxx",
      "KEY=sk-lf-1234567890",
      "LANGFUSE_INIT_PROJECT_SECRET_KEY=sk-lf-ops7-k2m9q4zt",
      `KEY=phc_${"Ab3".repeat(15)}`,
      `KEY=${syntheticKeyMarker("posthog_personal")}`,
      `const dsn = "${dsn(syntheticKeyMarker("sentry_dsn_password"))}";`,
      `const dsn = "${dsn("0".repeat(32))}";`,
      `const dsn = "https://${"3f9a1c7e5b2d4f6a8c0e2b4d6f8a1c3e"}@o0.ingest.example.io/1";`,
    ];
    for (const t of texts) expect(found(`${t}\n`), t.slice(0, 24)).toEqual([]);
  });
});

describe("synthetic keys", () => {
  it("are built from the knowledge base's shape, deterministically, one value per marker id", () => {
    for (const kind of Object.keys(SYNTHETIC_KEYS)) {
      expect(syntheticKey(kind, kb)).toBe(syntheticKey(kind, kb));
      expect(syntheticKey(`${kind}_2`, kb)).not.toBe(syntheticKey(kind, kb));
      expect(syntheticKey(kind, kb)).not.toContain(SYNTHETIC_KEY_MARKER_START);
    }
    expect(syntheticKey("posthog_personal", kb)).toMatch(/^phx_[A-Za-z0-9]{40,49}$/);
    expect(syntheticKey("helicone_proxy", kb)).toMatch(/^sk-helicone-proxy-/);
    expect(syntheticKey("sentry_dsn_password", kb)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("refuses a marker id that names no kind", () => {
    expect(() => syntheticKey("posthog_public", kb)).toThrow(/names no kind/);
    expect(() => materialiseSecrets(`KEY=${syntheticKeyMarker("nothing_known")}\n`, kb)).toThrow(/names no kind/);
  });

  it("replaces every marker in a fixture's copy; a marker left unreplaced (malformed) is found", () => {
    const root = tempDir("synthetic-keys");
    dirs.push(root);
    mkdirSync(path.join(root, "sub"));
    writeFileSync(path.join(root, ".env"), `A=${syntheticKeyMarker("posthog_personal")} # expect: SH-003 code\nB=${syntheticKeyMarker("posthog_personal", 2)}\n`);
    writeFileSync(path.join(root, "sub", "a.ts"), `export const k = "${SYNTHETIC_KEY_MARKER_START}Posthog__";\n`);
    writeFileSync(path.join(root, "plain.ts"), "export const k = 1;\n");
    expect(materialiseSecretsIn(root, kb)).toEqual([".env", "sub/a.ts"]);
    const env = readFileSync(path.join(root, ".env"), "utf8");
    expect(env).toBe(`A=${syntheticKey("posthog_personal", kb)} # expect: SH-003 code\nB=${syntheticKey("posthog_personal_2", kb)}\n`);
    expect(found(env)).toEqual(["1 posthog personal API key", "2 posthog personal API key"]);
    expect(markersLeftIn(root)).toEqual(["sub/a.ts"]);
  });
});

/** The tracked files of this folder that are text (no NUL byte), relative. */
function trackedTextFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "-z", "--", "."], { cwd: PACKAGE_ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
  return out
    .split("\0")
    .filter((f) => f !== "")
    .filter((f) => !readFileSync(path.join(PACKAGE_ROOT, f)).includes(0))
    .sort();
}

describe("the tracked files", () => {
  const files = trackedTextFiles();

  it(`hold no realistic secret key (${files.length} text files)`, () => {
    const hits = files.flatMap((f) => realisticSecretValues(readFileSync(path.join(PACKAGE_ROOT, f), "utf8"), kb).map((v) => `${f}:${v.line} a ${v.vendor} ${v.keyName} (${v.length} characters)`));
    expect(hits).toEqual([]);
  });

  it("in the fixtures, write only markers that name a kind, and each stands for a realistic key once replaced", () => {
    const fixtures = path.relative(PACKAGE_ROOT, FIXTURES_ROOT).split(path.sep).join("/");
    const problems: string[] = [];
    let markers = 0;
    for (const f of files.filter((x) => x.startsWith(`${fixtures}/`) && x !== `${fixtures}/README.md`)) {
      const text = readFileSync(path.join(PACKAGE_ROOT, f), "utf8");
      if (!text.includes(SYNTHETIC_KEY_MARKER_START)) continue;
      markers += [...text.matchAll(SYNTHETIC_KEY_MARKER)].length;
      let replaced: string;
      try {
        replaced = materialiseSecrets(text, kb);
      } catch (e) {
        problems.push(`${f}: ${(e as Error).message}`);
        continue;
      }
      if (replaced.includes(SYNTHETIC_KEY_MARKER_START)) problems.push(`${f}: a marker that is not one of the form syntheticKeyMarker writes`);
      else if (realisticSecretValues(replaced, kb).length === 0) problems.push(`${f}: its markers give no realistic key`);
    }
    expect(problems).toEqual([]);
    expect(markers).toBeGreaterThan(0);
  });
});
