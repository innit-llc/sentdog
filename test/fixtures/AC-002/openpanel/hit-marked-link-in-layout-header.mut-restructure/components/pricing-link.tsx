export function PricingLink() {
  const placement = "header";
  return <a href="/pricing" data-placement={placement} data-track="pricing-open">Pricing</a>; /* expect: AC-002 code */
}
