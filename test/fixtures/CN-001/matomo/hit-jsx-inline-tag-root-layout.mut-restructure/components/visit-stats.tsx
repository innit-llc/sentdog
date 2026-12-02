import Script from "next/script";

const TAG = `
  var _paq = window._paq = window._paq || [];
  _paq.push(["trackPageView"]); // expect: CN-001 vendor-default
  _paq.push(["enableLinkTracking"]);
  (function () {
    var u = "https://stats.example.com/";
    _paq.push(["setTrackerUrl", u + "matomo.php"]);
    _paq.push(["setSiteId", "7"]);
    var d = document, g = d.createElement("script"), s = d.getElementsByTagName("script")[0];
    g.async = true; g.src = u + "matomo.js"; s.parentNode.insertBefore(g, s);
  })();
`;

export function VisitStats() {
  return <Script id="visit-stats" strategy="afterInteractive" dangerouslySetInnerHTML={{ __html: TAG }} />;
}
