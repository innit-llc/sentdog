// A version read as the "latest" (an unversioned or latest CDN URL, an unversioned snippet) is the latest as of the
// vendor's own check date: the date its lookup reads defaults at. The header's date is the newest row of any vendor
// and may be later; it is never printed beside one vendor's latest version.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { vendorOf } from "../../src/kb/lookup.ts";
import { runInventory, runScanChecked } from "../../src/pipeline.ts";
import { renderPrettyInventory, renderPrettyScan } from "../../src/report/pretty.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PAGE = [
  "<!doctype html>",
  "<html>",
  "  <head>",
  '    <script src="https://browser.sentry-cdn.com/latest/bundle.min.js" crossorigin="anonymous"></script>',
  "    <script>",
  '      Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", sendDefaultPii: true });',
  "    </script>",
  "  </head>",
  "</html>",
  "",
].join("\n");

describe("the date of a latest version", () => {
  it("is the vendor's own check date, in the scan's and the inventory's vendor line", () => {
    const root = tempDir("latest-as-of");
    dirs.push(root);
    writeTree(root, { "index.html": PAGE });
    const kb = loadKnowledgeBase();
    const own = vendorOf(kb, "sentry")?.checked;
    expect(own).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const run = runScanChecked({ target: root, config: defaultConfig(), experimental: false });
    const scanLine = renderPrettyScan(run.report, { color: false, elapsedMs: null }, run.notes === undefined ? {} : { notes: run.notes })
      .split("\n")
      .find((l) => l.startsWith("Sentry "));
    const inventory = runInventory({ target: root, config: defaultConfig(), experimental: false });
    const inventoryLine = renderPrettyInventory(inventory.report, { color: false, elapsedMs: null }, { kb })
      .split("\n")
      .find((l) => l.startsWith("Sentry "));
    for (const line of [scanLine, inventoryLine]) {
      expect(line).toContain(`(latest as of ${own})`);
      if (kb.checked !== own) expect(line).not.toContain(kb.checked);
    }
  });
});
