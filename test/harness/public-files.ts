// What the files of the public repository must hold, for the two readers that must agree: the
// test of the public documents (test/release/) and the export of the public tree in the private
// workspace, which refuses a tree without these.

/** LICENSE: the FSL-1.1-ALv2 text with INNIT LLC as the licensor (2026-11-30). */
export const LICENSE_MARKS: readonly RegExp[] = [
  /^# Functional Source License, Version 1\.1, ALv2 Future License$/m,
  /^FSL-1\.1-ALv2$/m,
  /^Copyright \d{4}(?:-\d{4})? INNIT LLC$/m,
];

/**
 * Pointers into the private workspace's records, which no public file may hold: the design and
 * requirement documents (a section sign, a requirement id such as the two-digit form of an "FR",
 * "NR" or "SR" id, the documents' names), the build's milestones, its agents, checks and rounds, and
 * its decisions. A public file states the fact or the reason in words; git and the private records
 * keep where it came from. Rule ids (three digits, `SR-001`) are not pointers. The patterns are
 * written so that this file does not match them itself (a character class splits each literal word).
 */
export const PRIVATE_CITATION_PATTERNS: readonly { re: RegExp; what: string }[] = [
  { re: /\u00a7/, what: "a section sign (a design section)" },
  { re: /\b(?:F|N|S)R-?\d{2}\b/, what: "a requirement id" },
  { re: /\b(?:[d]esign|[p]lan|[r]equirements)[ -]v1\b/i, what: "a private document's name" },
  { re: /\b(?:[d]esign|[p]lan|[r]equirements) section \d/i, what: "a private document's section" },
  { re: /\bkb-[c]orrections\b/, what: "the private corrections record" },
  { re: /(?<![\w$#.@/-])M[0-5](?:[a-zA-Z]\d?[a-z]?)?(?!\w|\.\w|[ ,]-?\d)/, what: "a milestone" },
  { re: /\b[c]heck-m\d/, what: "a check id" },
  { re: /\b(?:R[C]|P[W])\d\b|\bU[Q]\b|\bF[X]\d[a-z]?\b|\b[a]gent [A-Z]{1,3}\d/, what: "an agent or check id" },
  { re: /\b(?:[f]ix|[t]erminal|[r]eview) rounds? \d/i, what: "a review round" },
  { re: /\b[c]orpus (?:decisions?|run \d)|\b[d]ecision [A-Z]{1,2}\d+\b|\b(?:[o]wner|[p]arent)(?:'s)? [d]ecision\b/i, what: "a recorded decision" },
  { re: /\bsee open[Q]uestions\b|\b[S]TATE file\b|\b[H]ANDOFF\b|\b[O]wner: |\bgroup \([a-e]\)|\bgroup [a-e]\d? [r]equest\b/, what: "a build-process note" },
  // A corpus tree id: a milestone letter and digit with a lower-case letter, a hyphen and a number, or
  // a stage id with a hyphen, "r", "n" or "pr" and a number. Describe the shape of the code instead.
  { re: /(?<![\w./-])(?:m\d[a-z]-\d+|s\d[a-z]?-(?:r|n|pr)\d+)(?![\w-])/, what: "a corpus tree id" },
];

/** The private citations in `text`: each pattern's first match, with its line (1-based). */
export function privateCitations(text: string): { line: number; what: string; match: string }[] {
  const out: { line: number; what: string; match: string }[] = [];
  for (const { re, what } of PRIVATE_CITATION_PATTERNS) {
    const m = re.exec(text);
    if (m) out.push({ line: text.slice(0, m.index).split("\n").length, what, match: m[0] });
  }
  return out;
}
