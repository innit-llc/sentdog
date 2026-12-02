import TagScript from "next/script";

export default function SiteFrame({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <TagScript src="https://www.googletagmanager.com/gtag/js?id=G-FIXTURE01" strategy="afterInteractive" />
        <TagScript id="tag-bootstrap" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag() { dataLayer.push(arguments); }
            var visitor = window.visitorRecord || {};
            gtag("js", new Date());
            gtag("config", "G-FIXTURE01", {
              user_id: visitor.email, // expect: ID-001 code
            });
          `}
        </TagScript>
      </body>
    </html>
  );
}
