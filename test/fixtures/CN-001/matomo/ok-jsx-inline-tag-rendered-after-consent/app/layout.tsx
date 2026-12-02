import { cookies } from "next/headers";
import Script from "next/script";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const agreed = (await cookies()).get("stats-consent")?.value === "yes";
  return (
    <html lang="en">
      <body>
        {children}
        {agreed ? (
          <Script id="visit-stats" strategy="afterInteractive">
            {`
              var _paq = window._paq = window._paq || [];
              _paq.push(["trackPageView"]);
              (function () {
                var u = "https://stats.example.com/";
                _paq.push(["setTrackerUrl", u + "matomo.php"]);
                _paq.push(["setSiteId", "7"]);
                var d = document, g = d.createElement("script"), s = d.getElementsByTagName("script")[0];
                g.async = true; g.src = u + "matomo.js"; s.parentNode.insertBefore(g, s);
              })();
            `}
          </Script>
        ) : null}
      </body>
    </html>
  );
}
