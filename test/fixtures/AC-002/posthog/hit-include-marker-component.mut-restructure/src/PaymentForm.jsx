export function PaymentForm() {
  return (
    <form>
      <fieldset>
        <input className="ph-include" /> {/* expect: AC-002 code */}
      </fieldset>
    </form>
  );
}
