import posthog from "posthog-js";

posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved

export function AccountCard({ holder }) {
  return (
    <section>
      {/* sentdog-ignore SR-032 -- the card shows the signed-in user their own name */}
      <p className="ph-sensitive">{holder}</p> {/* expect: SR-032 unresolved suppressed */}
    </section>
  );
}
