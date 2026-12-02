import { Button } from "./ui/button";

export function SignupBanner() {
  return (
    <section>
      <Button data-track="signup-open" data-plan="team">Start free</Button> {/* expect: AC-002 unresolved */}
    </section>
  );
}
