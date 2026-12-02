import posthog from "posthog-js";

posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved

export function AccountCard({ holder, card }) {
  return (
    <section>
      <h2>
        /* sentdog-ignore SR-032 -- the card shows the signed-in user their own name */
      </h2><p className="ph-sensitive">{holder}</p> {/* expect: SR-032 unresolved */}
    </section>
  );
}
