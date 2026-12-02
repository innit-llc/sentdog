function loadScript(url: string) {
  const s = document.createElement("script");
  s.src = url;
  s.async = true;
  document.head.appendChild(s);
}

loadScript("https://js.hs-scripts.com/3141592.js"); // expect-init: hubspot hubspot-script
