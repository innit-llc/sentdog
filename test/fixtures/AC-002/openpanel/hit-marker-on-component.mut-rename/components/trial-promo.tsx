import { ActionButton } from "./ui/action-button";

export function TrialPromo() {
  return (
    <section>
      <ActionButton data-track="trial-start" data-tier="pro">Try it</ActionButton> {/* expect: AC-002 unresolved */}
    </section>
  );
}
