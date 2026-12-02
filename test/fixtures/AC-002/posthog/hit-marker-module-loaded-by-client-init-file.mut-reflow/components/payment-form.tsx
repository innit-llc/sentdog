export function PaymentForm() {
  return (
    <form>
      <input
        name="card-holder"
        className="ph-include" /* expect: AC-002 code */
      />
    </form>
  )
}
