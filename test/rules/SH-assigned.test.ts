// SH-003 for secret keys with no distinctive form: read where they are assigned (KbKey.envVars in
// deployment files, KbKey.initOptions in code), never by the value's form, at "unresolved" unless the
// shape is verified; an obvious filler, another variable and an environment read give nothing; and the
// value is hidden in every output format (terminal, JSON, SARIF, Markdown), on every line that shows it.
import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { assignedEnvFacts } from "../../src/facts/deploy.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import { renderMarkdown } from "../../src/report/markdown.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { renderSarif } from "../../src/report/sarif.ts";
import { RULES } from "../../src/rules/index.ts";
import { UNVERIFIED_ISSUED_PART } from "../../src/rules/core.ts";
import type { Finding } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const VALUE = "m4q8z1tk7wd0rx3vb6ny2pc9lfj5sh0e";
const OTHER = "c7v2n9qx4tw8kz1mb5rd0hy6pj3lfs8g";

function scan(tree: Record<string, string>) {
  const target = tempDir("assigned-keys-");
  dirs.push(target);
  writeTree(target, tree);
  const run = runScanChecked({ target, config: loadConfig(createTargetFs(target), null), experimental: false });
  return { ...run, target };
}

function sh3(findings: readonly Finding[]): string[] {
  return findings.filter((f) => f.ruleId === "SH-003").map((f) => `${f.vendor} ${f.certainty} ${f.location.file}:${f.location.startLine}:${f.location.startColumn}`);
}

describe("deployment lines that assign a key to the variable its SDK reads", () => {
  const read = (line: string) => assignedEnvFacts(".env", 1, line, kb).map((k) => `${k.vendor} ${k.location.startColumn}-${k.location.endColumn} ${k.text} ${k.isEnvFallback}`);
  it("reads NAME=value, export, ENV/ARG, a compose list item, --build-arg, NAME: value and ${NAME:-value}", () => {
    expect(read(`AGENTOPS_API_KEY=${VALUE}`)).toEqual([`agentops 18-50 ${VALUE} false`]);
    expect(read(`export AGENTOPS_API_KEY="${VALUE}"`)).toEqual([`agentops 26-58 ${VALUE} false`]);
    expect(read(`ENV TRACELOOP_API_KEY=${VALUE}`)).toHaveLength(1);
    expect(read(`ENV TRACELOOP_API_KEY ${VALUE}`)).toHaveLength(1);
    expect(read(`ARG TRACELOOP_API_KEY=${VALUE}`)).toHaveLength(1);
    expect(read(`  - TRACELOOP_API_KEY=${VALUE}`)).toHaveLength(1);
    expect(read(`RUN docker build --build-arg TRACELOOP_API_KEY=${VALUE} .`)).toHaveLength(1);
    expect(read(`      WANDB_API_KEY: '${VALUE}'`)).toEqual([`weave 23-55 ${VALUE} false`]);
    expect(read(`      LUNARY_PRIVATE_KEY: \${LUNARY_PRIVATE_KEY:-${VALUE}}`)).toEqual([`lunary 49-81 ${VALUE} true`]);
    expect(read(`OPIK_API_KEY=${VALUE}; node worker.js`)).toEqual([`opik 14-46 ${VALUE} false`]);
  });
  it("gives nothing for an empty value, another variable, a block marker, a word for none, another name or a comparison", () => {
    for (const line of [
      "AGENTOPS_API_KEY=",
      'AGENTOPS_API_KEY=""',
      "AGENTOPS_API_KEY=$AGENTOPS_KEY",
      "AGENTOPS_API_KEY: ${AGENTOPS_API_KEY}",
      "AGENTOPS_API_KEY: |",
      "AGENTOPS_API_KEY: null",
      `MY_AGENTOPS_API_KEY=${VALUE}`,
      `agentops_api_key=${VALUE}`,
      `if [ "$AGENTOPS_API_KEY" == "${VALUE}" ]; then`,
    ]) {
      expect(read(line), line).toEqual([]);
    }
  });
});

describe("SH-003 for a key assigned to its variable or its init option", () => {
  it("is unresolved in a dotenv file and in a tied init's option, never by the value's form", () => {
    const { report } = scan({
      ".env": `AGENTOPS_API_KEY=${VALUE}\nUNRELATED_TOKEN=${OTHER}\n`,
      "src/tracing.ts": `import * as traceloop from "@traceloop/node-server-sdk";\n\ntraceloop.initialize({\n  appName: "worker",\n  apiKey: "${OTHER}",\n});\n`,
    });
    expect(sh3(report.findings)).toEqual([`agentops unresolved .env:1:18`, `traceloop unresolved src/tracing.ts:5:11`]);
    const f = report.findings.find((x) => x.ruleId === "SH-003" && x.vendor === "agentops");
    expect(f?.message.facts[0]).toContain("assigned to the environment variable AGENTOPS_API_KEY");
    expect(f?.message.inferences.map((i) => i.text)).toContain(UNVERIFIED_ISSUED_PART);
  });

  it("reads each AI vendor's init option that carries the key", () => {
    const { report } = scan({
      "src/a.ts": `import { initLogger } from "braintrust";\nexport const logger = initLogger({ projectName: "p", apiKey: "${VALUE}" });\n`,
      "src/b.ts": `import { PromptLayer } from "promptlayer";\nexport const pl = new PromptLayer({ apiKey: "${VALUE}" });\n`,
      "src/c.ts": `import lunary from "lunary";\nlunary.init({ appId: "app", privateKey: "${VALUE}" });\n`,
      "src/d.ts": `import { Opik } from "opik";\nexport const client = new Opik({ apiKey: "${VALUE}" });\n`,
      "src/e.ts": `import { register } from "@arizeai/phoenix-otel";\nregister({ projectName: "p", apiKey: "${VALUE}" });\n`,
      "src/f.ts": `import { agentops } from "agentops";\nawait agentops.init({ apiKey: "${VALUE}" });\n`,
    });
    expect(sh3(report.findings).map((s) => s.split(" ").slice(0, 2).join(" ")).sort()).toEqual(
      ["agentops unresolved", "braintrust unresolved", "lunary unresolved", "openinference unresolved", "opik unresolved", "promptlayer unresolved"].sort(),
    );
  });

  it("gives nothing for an environment read, a filler, an untied call or a public key", () => {
    const { report } = scan({
      ".env": "TRACELOOP_API_KEY=your-traceloop-api-key\nLUNARY_PUBLIC_KEY=" + VALUE + "\n",
      "src/tracing.ts": `import * as traceloop from "@traceloop/node-server-sdk";\n\ntraceloop.initialize({ apiKey: process.env.TRACELOOP_API_KEY });\ntraceloop.initialize({ apiKey: "xxxxxxxxxxxxxxxx" });\n`,
      "src/other.ts": `function initialize(o: { apiKey: string }) { return o; }\ninitialize({ apiKey: "${OTHER}" });\n`,
    });
    expect(sh3(report.findings)).toEqual([]);
  });
});

describe("the assigned value never reaches an output", () => {
  // The value stands on the init's own line, so other findings' evidence lines show it too.
  const { report, notes, inits, target } = scan({
    ".env": `AGENTOPS_API_KEY=${VALUE}\n`,
    "docker-compose.yml": `services:\n  app:\n    environment:\n      LUNARY_PRIVATE_KEY: \${LUNARY_PRIVATE_KEY:-${OTHER}}\n`,
    "src/agent.ts": `import { agentops } from "agentops";\nawait agentops.init({ apiKey: "${OTHER}" }); // ${VALUE}\n`,
  });
  it("finds the keys", () => {
    expect(sh3(report.findings).length).toBe(3);
  });
  it("hides them in the terminal, JSON, SARIF and Markdown output", () => {
    const fs = createTargetFs(target);
    const terminal = renderPrettyScan(report, { color: false, elapsedMs: null }, { rules: RULES, verbose: true, ...(inits === undefined ? {} : { inits }), ...(notes === undefined ? {} : { notes }) });
    const outputs = {
      terminal,
      json: renderJson(report),
      sarif: renderSarif(report, { rules: RULES, readBytes: (f) => fs.readBytes(f), baseline: false }),
      markdown: renderMarkdown(report, { terminal, failing: 0, exitCode: 0 }),
    };
    for (const [format, text] of Object.entries(outputs)) {
      expect(text.includes(VALUE), format).toBe(false);
      expect(text.includes(OTHER), format).toBe(false);
    }
    expect(outputs.json).toContain("<redacted>");
  });
});

describe("the knowledge base's assignment rows", () => {
  const vendor = (keys: unknown[], shapes: unknown[] = []) => ({ ...structuredClone(kb.vendors.find((v) => v.vendor === "agentops")), keys, initShapes: shapes });
  const shape = kb.vendors.find((v) => v.vendor === "agentops")?.initShapes ?? [];
  const ev = [{ kind: "doc", url: "https://example.invalid/docs", quote: "reads X_KEY", retrieved: "2026-12-01" }];
  it("names variables and options only for a key that is not public by design, and only its own init shapes", () => {
    const ok = validateKbVendor(vendor([{ name: "k", pattern: null, publicByDesign: false, status: "unverified", evidence: [], envVars: [{ name: "X_KEY", status: "verified-doc", evidence: ev }], initOptions: [{ shapes: ["agentops-init"], path: ["apiKey"], status: "verified-doc", evidence: ev }] }], shape));
    expect(ok.filter((p) => p.pointer.startsWith("/keys"))).toEqual([]);
    const bad = validateKbVendor(vendor([{ name: "k", pattern: null, publicByDesign: true, status: "unverified", evidence: [], envVars: [{ name: "X KEY", status: "verified-doc", evidence: ev }], initOptions: [{ shapes: ["nope"], path: [""], status: "verified-doc", evidence: [] }] }], shape)).map((p) => p.pointer);
    expect(bad).toEqual(expect.arrayContaining(["/keys/0/envVars", "/keys/0/envVars/0/name", "/keys/0/initOptions/0/shapes/0", "/keys/0/initOptions/0/path", "/keys/0/initOptions/0/evidence"]));
  });
  it("every verified row of the shipped knowledge base names a variable or an option of its own key's vendor", () => {
    const rows = kb.vendors.flatMap((v) => v.keys.flatMap((k) => [...(k.envVars ?? []).map((r) => ({ r, env: true })), ...(k.initOptions ?? []).map((r) => ({ r, env: false }))].map(({ r, env }) => `${v.vendor} ${k.name} ${env ? "env" : "option"} ${r.status}`)));
    expect(rows.filter((r) => !r.endsWith(" unverified")).length).toBeGreaterThanOrEqual(15);
    // An unverified row is an init option kept only so the value written there is hidden in every
    // output (src/facts/assigned.ts optionSecretTexts); it never gives a key fact. A variable row is verified.
    expect(rows.filter((r) => r.endsWith(" unverified") && !r.endsWith(" option unverified"))).toEqual([]);
  });
});
