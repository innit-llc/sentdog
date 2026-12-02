import Script from "next/script";

export function SupportChat({ portalId }: { portalId: string }) {
  return <Script id="hs-script-loader" strategy="afterInteractive" src={`https://js.hs-scripts.com/${portalId}.js`} />; // expect-init: hubspot hubspot-script
}
