import Pixel from "tiktok-pixel";
export function bootTracking(account) {
  Pixel.init(import.meta.env.VITE_AD_TAG, { phone_number: account.mobile }); // expect: ID-002 code
  Pixel.pageView();
}
