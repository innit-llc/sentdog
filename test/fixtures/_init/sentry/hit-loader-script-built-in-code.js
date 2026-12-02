const LOADER_PATH = "https://js.sentry-cdn.com/";

export function startErrorReporting(publicKey) {
  const element = document.createElement("script");
  element.setAttribute("crossorigin", "anonymous");
  element.setAttribute("src", LOADER_PATH + publicKey + ".min.js"); // expect-init: sentry sentry-loader-script
  document.head.appendChild(element);
}
