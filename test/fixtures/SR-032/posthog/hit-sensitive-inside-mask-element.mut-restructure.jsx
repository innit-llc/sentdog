import posthog from "posthog-js";

const options = { api_host: "https://eu.i.posthog.com" };
posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", options); // expect: SR-001 unresolved

export const AccountCard = ({ holder }) => (
  <section className="ph-mask">
    <>
      <p className="ph-sensitive">{holder}</p>
    </>
  </section>
);
