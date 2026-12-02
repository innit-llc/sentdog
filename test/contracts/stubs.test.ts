// The module map of ARCHITECTURE.md: every contract function exists where the map says. A stage
// that is not built throws NotImplementedError naming itself; once a group builds it, its own tests
// take over and the stub check below is skipped for that function.

import { describe, expect, it } from "vitest";
import { NotImplementedError } from "../../src/errors.ts";
import * as walk from "../../src/walk/walk.ts";
import * as prefilter from "../../src/walk/prefilter.ts";
import * as extract from "../../src/extract/extract.ts";
import * as parse from "../../src/parse/parse.ts";
import * as facts from "../../src/facts/facts.ts";
import * as init from "../../src/facts/init.ts";
import * as conditions from "../../src/facts/conditions.ts";
import * as resolve from "../../src/resolve/resolve.ts";
import * as semver from "../../src/version/semver.ts";
import * as lockfile from "../../src/version/lockfile.ts";
import * as version from "../../src/version/version.ts";
import * as kbKey from "../../src/version/kb-key.ts";
import * as kbLoad from "../../src/kb/load.ts";
import * as kbSchema from "../../src/kb/schema.ts";
import * as kbLookup from "../../src/kb/lookup.ts";
import * as reach from "../../src/reach/reach.ts";
import * as effective from "../../src/effective/effective.ts";
import * as config from "../../src/config/config.ts";
import * as pretty from "../../src/report/pretty.ts";
import * as redact from "../../src/report/redact.ts";
import * as assemble from "../../src/report/assemble.ts";

const CONTRACT: Record<string, { group: string; module: Record<string, unknown>; functions: string[] }> = {
  "src/walk/walk.ts": { group: "a", module: walk, functions: ["walkTarget", "classifyFile"] },
  "src/walk/prefilter.ts": { group: "a", module: prefilter, functions: ["buildNeedles", "prefilter"] },
  "src/extract/extract.ts": { group: "a", module: extract, functions: ["extractMarkup", "wholeFileBlock"] },
  "src/parse/parse.ts": { group: "a", module: parse, functions: ["parseBlock"] },
  "src/facts/facts.ts": { group: "b", module: facts, functions: ["collectFacts"] },
  "src/facts/init.ts": { group: "b", module: init, functions: ["findInitSites"] },
  "src/facts/conditions.ts": { group: "b", module: conditions, functions: ["enclosingConditions"] },
  "src/resolve/resolve.ts": { group: "b", module: resolve, functions: ["createResolver", "resolveImportPath"] },
  "src/version/semver.ts": { group: "c", module: semver, functions: ["parseVersion", "compareVersions", "satisfies"] },
  "src/version/lockfile.ts": { group: "c", module: lockfile, functions: ["buildLockfileIndex"] },
  "src/version/version.ts": { group: "c", module: version, functions: ["resolvePackageVersion", "versionFromScriptUrl"] },
  "src/version/kb-key.ts": { group: "c", module: kbKey, functions: ["kbLookupKey"] },
  "src/kb/load.ts": { group: "d", module: kbLoad, functions: ["loadKnowledgeBase"] },
  "src/kb/schema.ts": { group: "d", module: kbSchema, functions: ["validateKbVendor"] },
  "src/kb/lookup.ts": { group: "d", module: kbLookup, functions: ["vendorOf", "optionsForConcern", "lookupDefault"] },
  "src/reach/reach.ts": { group: "e", module: reach, functions: ["findEntryPoints", "computeReachability"] },
  "src/effective/effective.ts": { group: "e", module: effective, functions: ["computeEnablement", "computeEffective", "computeDestination"] },
  "src/config/config.ts": { group: "e", module: config, functions: ["defaultConfig", "loadConfig"] },
  "src/report/pretty.ts": { group: "e", module: pretty, functions: ["renderPrettyScan", "renderPrettyInventory"] },
  "src/report/redact.ts": { group: "e", module: redact, functions: ["redactEvidence"] },
  "src/report/assemble.ts": { group: "e", module: assemble, functions: ["summarizeVendors", "notVisibleFromCode", "buildFindings"] },
};

describe("contract functions exist where the module map says", () => {
  for (const [file, entry] of Object.entries(CONTRACT)) {
    for (const fn of entry.functions) {
      it(`group (${entry.group}) ${file} exports ${fn}`, () => {
        expect(typeof entry.module[fn]).toBe("function");
      });
    }
  }
});

describe("a stub names its stage when called", () => {
  it("walkTarget, while not built, throws NotImplementedError with a stage name", (ctx) => {
    try {
      walk.classifyFile("src/a.ts");
    } catch (err) {
      expect(err).toBeInstanceOf(NotImplementedError);
      expect((err as NotImplementedError).stage).toMatch(/\S/);
      return;
    }
    ctx.skip("classifyFile is built; the walk's tests cover it");
  });
});
