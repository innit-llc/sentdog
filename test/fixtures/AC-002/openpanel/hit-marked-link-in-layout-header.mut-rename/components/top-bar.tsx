export function TopBar() {
  return (
    <nav>
      <a href="/plans" data-track="plans-open" data-slot="nav">Plans</a> {/* expect: AC-002 code */}
    </nav>
  );
}
