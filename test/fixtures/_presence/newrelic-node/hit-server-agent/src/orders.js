const newrelic = require("newrelic");

function placeOrder(order) {
  newrelic.addCustomAttribute("orderSize", order.items.length);
  try {
    return order.items.map((item) => item.sku);
  } catch (err) {
    newrelic.noticeError(err);
    throw err;
  }
}
module.exports = { placeOrder };
