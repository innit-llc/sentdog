import LoaderScript from "next/script";

export function SupportChat() {
  return <LoaderScript id="support-loader" strategy="lazyOnload" src="https://js.hs-scripts.com/3141592.js" />; // expect-init: hubspot hubspot-script
}
