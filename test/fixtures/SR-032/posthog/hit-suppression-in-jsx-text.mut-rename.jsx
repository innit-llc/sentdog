import analytics from "posthog-js";

analytics.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved

export function AccountCard({ holder, card }) {
  return (
    <section>
      <h3>// sentdog-ignore SR-032 -- the panel shows the signed-in user their own name</h3>
      <p className="ph-sensitive owner">{holder}</p> {/* expect: SR-032 unresolved */}
    </section>
  );
}
