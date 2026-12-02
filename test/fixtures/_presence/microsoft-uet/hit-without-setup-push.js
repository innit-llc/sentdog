// The UET tag is loaded by a tag manager; the app queues a conversion for it.
export function purchased(order) {
  window.uetq = window.uetq || [];
  window.uetq.push("event", "purchase", { revenue_value: order.total, currency: "EUR" });
}
