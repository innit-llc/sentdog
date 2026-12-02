const fieldClass = "ph-include";

export default function PaymentForm() {
  return (
    <form>
      <label>
        Card holder
        <input name="card-holder" className="ph-include" /> {/* expect: AC-002 code */}
      </label>
    </form>
  );
}

export { fieldClass };
