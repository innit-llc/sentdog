// SH-003: A vendor secret key is in source (concern key.embedded).
//
// Reports a key-shaped string (a knowledge-base key pattern) that is a secret: a key the knowledge base
// marks as not public by design (`publicByDesign: false`), or a URL-shaped key whose user info carries
// a password part (the public key is for clients, the password is not). Anywhere in the files read,
// including every deployment file (dotenv files of development and test runs too), written plainly or
// as a fallback. In code as in a deployment file (issuedPartState with verifiedShapeOnly):
// - a value whose issued part does not have the shape the knowledge base verifies, or that is an
//   obvious filler (`…-xxxxxxxxxxxxxxxx`, `…-your-access-key`, `…-1234567890`), is a placeholder and
//   gives nothing;
// - a value of another shape is read as a key at "unresolved" instead where the vendor also accepts
//   keys of other shapes (a self-hosted install's own key text: issuedPart.otherShapes);
// - a value is a secret key at "code" only with the key's full verified shape, a verified issued part
//   (decision U-F-SKLF); a match of a key whose knowledge-base shape is its prefix alone (a known
//   prefix followed by any key characters) is reported at "unresolved", as is a key of which only the
//   start is written (a template expression or an operand added with `+` follows it: code that
//   builds keys).
// A secret key with no distinctive form (no pattern) is read where it is assigned instead: a value
// given to an environment variable the vendor's SDK reads it from, in a deployment file, or a literal
// at an init option that carries it (src/facts/deploy.ts, src/facts/assigned.ts); never by its form
// alone, at "unresolved" unless its shape is verified, and an obvious filler gives nothing.
// An SDK that appears off does not lower it (gateOf in src/report/assemble.ts), reach does
// (buildFindings). The value never appears in the output: evidence lines and message facts are
// redacted (src/report/redact.ts), and the message names the key's kind and place only.

import type { Rule, RuleHit } from "../types.ts";
import { assignedWhere, issuedPartInference, issuedPartState, keyFacts, keyHit, secretReason } from "./core.ts";

export const SH_003: Rule = {
  id: "SH-003",
  title: "A vendor secret key is in source",
  checkTitle: "A vendor secret key may be in source",
  concern: "key.embedded",
  severity: "error",
  experimental: false,
  looksAt: "Key-shaped strings that are secrets: keys the vendor does not publish to browsers (personal or project secret API keys) and URL-shaped keys that carry a password part.",
  why: "Anyone who can read the repository or the shipped bundle can use a secret key: it gives access to the vendor project's data and settings, beyond sending events.",
  remediation: "Remove the secret from the source and the repository history, rotate it at the vendor, and read it on the server only from a secret store or an environment variable; clients need only the public key.",
  sends: "Exposes a secret key, which gives access to the {vendor} project's data and settings, to anyone who can read the code or the shipped bundle",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const k of keyFacts(input)) {
      const reason = secretReason(input, k);
      if (reason === null) continue;
      const issued = issuedPartState(input, k, true);
      if (issued === "placeholder") continue;
      const lower = issuedPartInference(issued);
      const assigned = assignedWhere(k);
      const what =
        assigned !== null
          ? `${issued === "partial" ? "The start of a value" : "A value"} assigned to ${assigned},`
          : issued === "key"
            ? `A ${k.keyName}`
            : issued === "partial"
              ? `The start of a value shaped like a ${k.keyName}`
              : `A value shaped like a ${k.keyName}`;
      const facts = [`${what} is written at ${k.location.file}:${k.location.startLine}; ${reason}`];
      const inferences = lower === null ? [] : [{ text: lower, certainty: "unresolved" as const }];
      const hit = keyHit(SH_003, input, k, SH_003.severity, { facts, inferences });
      out.push(lower === null ? hit : { ...hit, certainty: "unresolved" });
    }
    return out;
  },
};
