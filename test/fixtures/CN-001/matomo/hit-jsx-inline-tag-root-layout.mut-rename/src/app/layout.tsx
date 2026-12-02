import PageScript from "next/script";

export default function SiteShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>
        {children}
        <PageScript id="traffic-counter">
          {`
            var queue = window._paq = window._paq || [];
            queue.push(["trackPageView"]); // expect: CN-001 vendor-default
            queue.push(["enableLinkTracking"]);
            (function () {
              var base = "https://visits.example.org/";
              queue.push(["setTrackerUrl", base + "matomo.php"]);
              queue.push(["setSiteId", "12"]);
              var doc = document, el = doc.createElement("script"), first = doc.getElementsByTagName("script")[0];
              el.async = true; el.src = base + "matomo.js"; first.parentNode.insertBefore(el, first);
            })();
          `}
        </PageScript>
      </body>
    </html>
  );
}
