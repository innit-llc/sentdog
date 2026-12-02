// Declared dashboard settings are built from the knowledge base's dashboard settings (an unknown
// vendor or setting is an error with its line), count as strong as code, and show the configuration
// line in the provenance.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadConfig, validateDeclaredDashboard } from "../../src/config/config.ts";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import { ConfigError } from "../../src/errors.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { tempDir } from "../harness/tree.ts";
import { kbDefault, kbOf, lookupKey, option, site, vendor } from "../effective/fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("../effective/mocks.ts")).lookupMock(orig));

const kb = kbOf(
  vendor({
    options: [
      option("maskingLevel", "autocapture.inputs", { risky: [{ op: "equals", value: "free" }], defaults: [kbDefault("*", "normal")], dashboard: { canSet: true, precedence: "", evidence: [], rule: { kind: "dashboard-only" } } }),
      option("codeOnly", "pii.ip", { risky: [{ op: "equals", value: true }] }),
    ],
  }),
);

function load(text: string) {
  const root = tempDir("declared");
  writeFileSync(path.join(root, CONFIG_FILE_NAME), text);
  return loadConfig(createTargetFs(root), null);
}

describe("declared dashboard settings", () => {
  it("an unknown vendor or a setting the dashboard cannot set is an error with its line", () => {
    for (const [text, line] of [[`{"declared": {"dashboard": {"nobody": {\n"x": "1"}}}}`, 2], [`{"declared": {"dashboard": {"acme": {\n"codeOnly": "true"}}}}`, 2]] as const) {
      try {
        validateDeclaredDashboard(load(text), kb);
        throw new Error("expected an error");
      } catch (e) {
        expect(e).toBeInstanceOf(ConfigError);
        expect((e as ConfigError).line).toBe(line);
      }
    }
  });

  it("a declared value decides as strong as code and shows the configuration line", () => {
    const cfg = load(`{\n  "declared": {\n    "dashboard": { "acme": {\n      "maskingLevel": "free" } }\n  }\n}`);
    validateDeclaredDashboard(cfg, kb);
    const s = site();
    const setting = computeEffective(s, lookupKey(), kb, cfg, computeEnablement(s, lookupKey(), kb, cfg)).find((e) => e.concern === "autocapture.inputs");
    expect([setting?.state, setting?.certainty, setting?.decidedBy]).toEqual(["exposed", "code", { rule: "dashboard-only", winner: "declared" }]);
    expect(setting?.provenance).toEqual([{ kind: "declared", configFile: CONFIG_FILE_NAME, line: 4, key: "declared.dashboard.acme.maskingLevel" }]);
  });
});
