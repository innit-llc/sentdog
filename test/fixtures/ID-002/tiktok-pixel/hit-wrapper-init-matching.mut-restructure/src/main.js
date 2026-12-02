import TiktokPixel from "tiktok-pixel";
const matching = (viewer) => ({ email: viewer.email }); // expect: ID-002 code
export function startAds(viewer) {
  const advanced = matching(viewer);
  TiktokPixel.init(import.meta.env.VITE_TT_PIXEL, advanced);
  TiktokPixel.pageView();
}
