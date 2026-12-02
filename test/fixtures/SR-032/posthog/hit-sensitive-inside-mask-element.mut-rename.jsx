import tracker from "posthog-js";

tracker.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved

export function OwnerBadge({ owner }) {
  return (
    <div className="ph-mask">
      <span className="ph-sensitive">{owner}</span>
    </div>
  );
}
