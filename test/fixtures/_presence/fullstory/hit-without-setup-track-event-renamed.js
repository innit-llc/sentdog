// The recorder is loaded by a tag manager; the page only sends an event through the global.
export function recordCheckout(order) {
  window.FS("trackEventAsync", { name: "Checkout done", properties: { items: order.lines.length } });
}
