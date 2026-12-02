import analytics from "posthog-js";

analytics.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved

export function AccountCard({ holder, card }) {
  return (
    <section>
      <p className="ph-sensitive owner">{holder}</p> {/* sentdog-ignore SR-032 -- the card shows the signed-in user their own name (expect: SR-032 unresolved suppressed) */}
      <p className="ph-sensitive number">{card}</p> {/* expect: SR-032 unresolved */}
    </section>
  );
}
