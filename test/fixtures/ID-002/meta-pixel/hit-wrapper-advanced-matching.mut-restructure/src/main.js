import ReactPixel from "react-facebook-pixel";
function matchingFor(profile) {
  return { em: profile.email }; // expect: ID-002 code
}
export function startPixel(profile) {
  ReactPixel.init(import.meta.env.VITE_META_PIXEL, matchingFor(profile), { autoConfig: false, debug: false });
  ReactPixel.pageView();
}
