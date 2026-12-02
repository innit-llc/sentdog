import posthog from "posthog-js";

posthog.init( // expect: SR-001 unresolved
  "phc_fixtureKey0123456789abcdefghijklmnopqrstuv",
  { api_host: "https://eu.i.posthog.com" },
);

export function AccountCard({ holder }) {
  return (
    <section
      className="ph-mask"
    >
      <p
        className="ph-sensitive"
      >
        {holder}
      </p>
    </section>
  );
}
