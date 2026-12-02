export function CheckoutPanel() {
  return (
    <form>
      <input name="billing-name" className="ph-include" /> {/* expect: AC-002 code */}
    </form>
  );
}
