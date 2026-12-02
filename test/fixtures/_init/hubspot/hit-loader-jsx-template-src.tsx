export function SupportChat({ portalId }: { portalId: string }) {
  return <script id="hs-script-loader" async defer src={`//js.hs-scripts.com/${portalId}.js`} />; // expect-init: hubspot hubspot-script
}
