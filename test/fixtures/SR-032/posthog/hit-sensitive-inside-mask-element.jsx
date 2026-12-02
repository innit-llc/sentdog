import posthog from "posthog-js";

posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved

// The enclosing mask class keeps the text out, so SR-032 stays silent; the page text itself is SR-001's.
export function AccountCard({ holder }) {
  return (
    <section className="ph-mask">
      <p className="ph-sensitive">{holder}</p>
    </section>
  );
}
