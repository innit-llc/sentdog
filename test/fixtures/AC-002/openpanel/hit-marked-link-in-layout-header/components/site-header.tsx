export function SiteHeader() {
  return (
    <header>
      <a href="/pricing" data-track="pricing-open" data-placement="header">Pricing</a> {/* expect: AC-002 code */}
    </header>
  );
}
