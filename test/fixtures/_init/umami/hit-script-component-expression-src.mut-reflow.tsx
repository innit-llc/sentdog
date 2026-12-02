import Script from "next/script";

export function SiteStats({ trackerUrl, siteId }: { trackerUrl: string; siteId: string }) {
  return (
    <Script // expect-init: umami umami-script-tag
      src={trackerUrl}
      data-website-id={siteId}
      strategy="afterInteractive"
    />
  );
}
