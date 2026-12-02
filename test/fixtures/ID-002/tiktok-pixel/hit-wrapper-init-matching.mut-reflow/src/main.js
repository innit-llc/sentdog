import TiktokPixel from "tiktok-pixel";
export function startAds(viewer) {
  TiktokPixel.init(
    import.meta.env.VITE_TT_PIXEL,
    {
      email: viewer.email, // expect: ID-002 code
    },
    { debug: false }
  );
  TiktokPixel.pageView();
}
