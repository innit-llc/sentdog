import ReactPixel from "react-facebook-pixel";
export function startPixel(profile) {
  ReactPixel.init(import.meta.env.VITE_META_PIXEL, { em: profile.email });
  ReactPixel.pageView();
}
