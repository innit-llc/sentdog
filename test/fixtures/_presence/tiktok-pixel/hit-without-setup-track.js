// The TikTok pixel is loaded by a tag manager; the checkout reports the payment to it.
export function paid(order) {
  ttq.track("CompletePayment", { value: order.total, currency: "EUR" });
}
