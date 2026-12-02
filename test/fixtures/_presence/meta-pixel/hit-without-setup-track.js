// The pixel's snippet comes from a tag manager; the page only sends an event to it.
export function orderPlaced(order) {
  window.fbq("track", "Purchase", { value: order.total, currency: "EUR" });
}
