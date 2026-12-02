import AdPixel from "react-facebook-pixel";
export function bootAds(member) {
  AdPixel.init(import.meta.env.VITE_AD_PIXEL, { ph: member.cell }, { autoConfig: false, debug: false }); // expect: ID-002 code
  AdPixel.pageView();
}
