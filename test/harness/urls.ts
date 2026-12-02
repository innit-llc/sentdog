// A URL that a script-src or presence-list URL glob matches, for tests that build a page from the
// knowledge base's own patterns (one copy, shared by the tests that need it).

/** A URL the glob matches (a placeholder becomes text, a leading "any text" a host; a written scheme is kept as https). */
export function sampleUrl(glob: string): string {
  let u = glob.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^\*+/, "");
  if (u.startsWith("/")) u = `www.example.com${u}`;
  u = u.replace(/\*+$/, "").replace(/\*/g, "x1");
  if (!u.includes("/")) u += "/x.js";
  else if (u.endsWith("/")) u += "x.js";
  return `https://${u}`;
}
