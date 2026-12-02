import TiktokPixel from "tiktok-pixel";
export function startAds(cart) {
  TiktokPixel.init(import.meta.env.VITE_TT_PIXEL, {}, { debug: false });
  TiktokPixel.track("AddToCart", { content_id: cart.sku, value: cart.total });
}
