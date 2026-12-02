import { Button } from "./ui/button";

export function SignupCta({ plan }: { plan: string }) {
  const label = "Start free";
  return <Button data-plan={plan} data-track="signup-open">{label}</Button>; /* expect: AC-002 unresolved */
}
