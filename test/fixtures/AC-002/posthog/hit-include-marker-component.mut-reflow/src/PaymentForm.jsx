export function PaymentForm() {
  return (
    <form>
      <label>Holder</label><input className="field ph-include" name="card-holder"/> {/* expect: AC-002 code */}
    </form>
  );
}
