const CHAT_LOADER = "//js.hs-scripts.com/" + "2718281" + ".js";

export function SupportChat() {
  return <script id="hs-script-loader" async defer src={CHAT_LOADER} />; // expect-init: hubspot hubspot-script
}
