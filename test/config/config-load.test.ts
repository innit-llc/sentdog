// The configuration file: include, exclude, declared values, rule overrides, experimental; every
// value keeps its line; unknown keys and wrong types are errors (exit 2) that name the file and the
// line; the file is never shown by its absolute path.

import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultConfig, loadConfig } from "../../src/config/config.ts";
import { ConfigError } from "../../src/errors.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { tempDir } from "../harness/tree.ts";

const EXAMPLE = `{ "include": ["apps/web/**"], "exclude": ["**/*.test.*"],
  "declared": { "distribution": "saas", "consentRequired": true, "requireRegion": "eu", "sensitivePaths": ["src/features/billing/**"],
                "dashboard": { "posthog": { "sessionRecording": "on", "maskingLevel": "normal" } } },
  "rules": { "SR-007": "off", "ID-002": "warning" }, "experimental": false }
`;

function targetWith(text: string | null): string {
  const root = tempDir("config");
  if (text !== null) writeFileSync(path.join(root, CONFIG_FILE_NAME), text);
  return root;
}

function errorOf(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (e) {
    if (e instanceof ConfigError) return e;
    throw e;
  }
  throw new Error("expected a ConfigError");
}

describe("reading the configuration file", () => {
  it("reads the design's example, keeping each declared value's line", () => {
    const c = loadConfig(createTargetFs(targetWith(EXAMPLE)), null);
    expect(c.file).toBe(CONFIG_FILE_NAME);
    expect([c.include, c.exclude, c.experimental]).toEqual([["apps/web/**"], ["**/*.test.*"], false]);
    expect(c.declared.distribution).toEqual({ value: "saas", line: 2 });
    expect(c.declared.consentRequired).toEqual({ value: true, line: 2 });
    expect(c.declared.requireRegion).toEqual({ value: "eu", line: 2 });
    expect(c.declared.sensitivePaths).toEqual({ value: ["src/features/billing/**"], line: 2 });
    expect(c.declared.dashboard).toEqual({ posthog: { sessionRecording: { value: "on", line: 3 }, maskingLevel: { value: "normal", line: 3 } } });
    expect(c.rules).toEqual({ "SR-007": { value: "off", line: 4 }, "ID-002": { value: "warning", line: 4 } });
  });

  it("no file: the defaults", () => {
    expect(loadConfig(createTargetFs(targetWith(null)), null)).toEqual(defaultConfig());
  });

  it("an unknown key anywhere is an error with its line", () => {
    const e = errorOf(() => loadConfig(createTargetFs(targetWith(`{\n  "include": [],\n  "inclde": []\n}`)), null));
    expect([e.file, e.line]).toEqual([CONFIG_FILE_NAME, 3]);
    expect(e.message).toContain('unknown key "inclde"');
    expect(errorOf(() => loadConfig(createTargetFs(targetWith(`{"declared": {\n"region": "eu"}}`)), null)).line).toBe(2);
  });

  it("wrong types and values are errors with their line", () => {
    const cases: [string, number][] = [
      [`{"experimental": "yes"}`, 1],
      [`{"include": "src"}`, 1],
      [`{\n"declared": {"distribution": "cloud"}}`, 2],
      [`{"declared": {\n"consentRequired": 1}}`, 2],
      [`{"rules": {\n"SR-1": "off"}}`, 2],
      [`{"rules": {"SR-001":\n "high"}}`, 2],
      [`{"declared": {"dashboard": {"posthog": {\n"maskingLevel": 3}}}}`, 2],
    ];
    for (const [text, line] of cases) expect(errorOf(() => loadConfig(createTargetFs(targetWith(text)), null)).line, text).toBe(line);
  });

  it("broken JSON and a key given twice are errors with their line", () => {
    expect(errorOf(() => loadConfig(createTargetFs(targetWith(`{\n"include": [],\n}`)), null)).line).toBe(3);
    expect(errorOf(() => loadConfig(createTargetFs(targetWith(`{"include": [],\n"include": []}`)), null)).message).toContain("given twice");
  });

  it("--config inside the target is shown relative to it; outside it, by its base name only", () => {
    const root = targetWith(null);
    mkdirSync(path.join(root, "conf"));
    writeFileSync(path.join(root, "conf", "scan.json"), `{"experimental": true}`);
    const outside = tempDir("config-outside");
    writeFileSync(path.join(outside, "shared.json"), `{"experimental": true}`);
    const fs = createTargetFs(root);
    expect(loadConfig(fs, path.join(fs.root, "conf", "scan.json")).file).toBe("conf/scan.json");
    const c = loadConfig(fs, path.join(outside, "shared.json"));
    expect([c.file, c.experimental]).toEqual(["shared.json", true]);
    expect(errorOf(() => loadConfig(fs, path.join(outside, "missing.json"))).file).toBe("missing.json");
  });
});

describe("a configuration file the tool may not read", () => {
  it("a link from the target's configuration file to a file outside it is an error, not the defaults", () => {
    const root = targetWith(null);
    const outside = tempDir("config-link");
    writeFileSync(path.join(outside, "real.json"), `{"experimental": true}`);
    symlinkSync(path.join(outside, "real.json"), path.join(root, CONFIG_FILE_NAME));
    const e = errorOf(() => loadConfig(createTargetFs(root), null));
    expect([e.file, e.message]).toEqual([CONFIG_FILE_NAME, "could not be read (outside-target)"]);
  });
});
