import Script from "next/script";

const statsHost = process.env.NEXT_PUBLIC_STATS_HOST;
const siteId = process.env.NEXT_PUBLIC_STATS_SITE;

export function SiteStats() {
  if (!statsHost || !siteId) return null;
  const tag = <Script data-website-id={siteId} src={`${statsHost}/script.js`} />; // expect-init: umami umami-script-tag
  return tag;
}
