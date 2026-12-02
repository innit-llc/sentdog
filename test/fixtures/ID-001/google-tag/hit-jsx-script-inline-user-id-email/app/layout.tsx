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
            gtag("config", "G-FIXTURE01", {
              user_id: member.email, // expect: ID-001 code
            });
          `}
        </Script>
      </body>
    </html>
  );
}
