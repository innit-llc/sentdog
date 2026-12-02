function loadScript(url: string) {
  const s = document.createElement("script");
  s.src = url;
  document.head.appendChild(s);
}

loadScript("/assets/support-widget.js");
