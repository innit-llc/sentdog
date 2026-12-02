// SH-002: A vendor project key is baked into deployment defaults (concern key.embedded).
//
// Reports a key-shaped string (a knowledge-base key pattern) in a deployment file whose values are
// defaults every install keeps (isDeploymentDefaultsFile): a Dockerfile, a compose file, Helm
// values, `.env`, `.env.production` or a dotenv template (`.env.example`,
// `env.<name>.example`); not the dotenv files of development and test runs. An install that keeps
// these defaults sends its data to the project the key belongs to. The key is public by design, so
// the finding never speaks of a leak; that a self-hosted install sends to this key's project is said
// only when the configuration declares a self-hosted distribution (then a warning; a note otherwise),
// exactly as SH-001. A key that is not public by design, or one with a secret part, is SH-003's.
// A commented line gives no key (the pipeline reads these files for key lines, src/facts/deploy.ts);
// a key carried in a URL whose issued part does not have the shape the knowledge base verifies, or an
// obvious filler, is a placeholder and gives nothing, and one whose shape the knowledge base does not
// verify, or of which only the start is written, is reported at "unresolved" (issuedPartState). Reach
// does not apply to a deployment file (buildFindings).

import type { Certainty, Rule, RuleHit } from "../types.ts";
import { distributionFact, isDeploymentDefaultsFile, issuedPartInference, issuedPartState, keyFacts, keyHit, secretReason, selfHosted, selfHostedSeverity } from "./core.ts";

export const SH_002: Rule = {
  id: "SH-002",
  title: "A vendor project key is baked into deployment defaults",
  checkTitle: "A vendor project key may be baked into deployment defaults",
  concern: "key.embedded",
  severity: "note",
  experimental: false,
  looksAt: "Key-shaped values in deployment files whose values every install keeps (Dockerfiles, compose files, Helm values, .env, .env.production and .env templates; not the .env files of development and test runs), and whether the configuration declares a self-hosted distribution.",
  why: "The key is public by design, so this is not a leak; but every install that keeps the deployment defaults sends its data to the project this key belongs to, which for a self-hosted distribution is the developer's own project.",
  remediation: "Replace the key in the deployment file with an empty value or a placeholder that the SDK treats as unset, and document that each install sets its own key.",
  sends: "Uses the key in the deployment defaults, so every install that keeps them sends its data to that key's {vendor} project",
  evaluate(input) {
    const out: RuleHit[] = [];
    const severity = selfHostedSeverity(input);
    const declared = selfHosted(input);
    const dist = distributionFact(input);
    for (const k of keyFacts(input)) {
      if (!isDeploymentDefaultsFile(k.location.file) || secretReason(input, k) !== null) continue;
      const issued = issuedPartState(input, k);
      if (issued === "placeholder") continue;
      const facts = [`A ${k.keyName} is written in the deployment file ${k.location.file} at line ${k.location.startLine}`];
      if (dist !== null) facts.unshift(dist);
      const lower = issuedPartInference(issued);
      const certainty: Certainty = lower === null ? "code" : "unresolved";
      const inferences: { text: string; certainty: Certainty }[] = declared === null ? [] : [{ text: "A self-hosted install that keeps this default sends its data to the project this key belongs to", certainty }];
      if (lower !== null) inferences.push({ text: lower, certainty: "unresolved" });
      out.push({ ...keyHit(SH_002, input, k, severity, { facts, inferences }), certainty });
    }
    return out;
  },
};
