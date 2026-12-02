import Script from "next/script";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script src="https://www.googletagmanager.com/gtag/js?id=G-FIXTURE01" strategy="afterInteractive" />
        <Script id="analytics-setup" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag() { dataLayer.push(arguments); }
            var member = window.memberProfile || {};
            gtag("js", new Date());
            gtag("config", "G-FIXTURE01", { user_id: member.id });
          `}
        </Script>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: `gtag("set", { user_id: member.email });` }} />
        <script src="/assets/site.js">{`gtag("set", { user_id: member.email });`}</script>
      </body>
    </html>
  );
}
