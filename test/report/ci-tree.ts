// A small target for the CI outputs (SARIF, Markdown, baseline), written from scratch: one init
// with a finding that fails CI and has a machine-applicable edit, a finding below the threshold on
// the same line, and a finding suppressed by a comment with a reason.

import { main } from "../../src/cli/main.ts";
import { SUPPRESSION_WORD } from "../../src/name.ts";
import type { TreeSpec } from "../harness/tree.ts";
import { fakeIo } from "../cli/reports.ts";

export const CI_TREE: TreeSpec = {
  "package.json": JSON.stringify({ name: "sample-shop", version: "1.0.0", private: true, main: "src/index.ts", dependencies: { "@sentry/browser": "10.30.0" } }, null, 2),
  "package-lock.json": JSON.stringify(
    { name: "sample-shop", lockfileVersion: 3, packages: { "": { name: "sample-shop", dependencies: { "@sentry/browser": "10.30.0" } }, "node_modules/@sentry/browser": { version: "10.30.0" } } },
    null,
    2,
  ),
  "src/index.ts": [
    'import * as Sentry from "@sentry/browser";',
    "",
    "Sentry.init({",
    '  dsn: "https://public@o1.ingest.de.sentry.io/1",',
    "  replaysSessionSampleRate: 0.1,",
    "  integrations: [",
    "    Sentry.replayIntegration({",
    "      maskAllText: false,",
    `      // ${SUPPRESSION_WORD} SR-003 -- product photos only, no customer media`,
    "      blockAllMedia: false,",
    "    }),",
    "  ],",
    "});",
    "",
  ].join("\n"),
};

/** Runs the CLI in process; `written` holds what --out would write. */
export function runCli(args: readonly string[], cwd?: string): { code: number; out: string; err: string; written: { path: string; text: string }[] } {
  const io = fakeIo(cwd === undefined ? {} : { cwd });
  const code = main(args, io);
  return { code, out: io.out, err: io.err, written: io.written };
}
