export function SiteHeader() {
  return <header><a
      href="/pricing"
      data-track="pricing-open" /* expect: AC-002 code */
      data-placement="header"
    >Pricing</a></header>;
}
