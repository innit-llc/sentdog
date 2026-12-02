import { Button } from "./ui/button";

export function SignupBanner() {
  return <section><Button
      data-plan="team"
      data-track="signup-open" /* expect: AC-002 unresolved */
    >Start free</Button></section>;
}
