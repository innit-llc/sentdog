const MEASUREMENT = "G-FIXTURE01";

const TAG_SETUP = `
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag("js", new Date());
  gtag("config", "${MEASUREMENT}");
  gtag("set", {
    user_id: window.memberProfile.email, // expect: ID-001 code
  });
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script async src={`https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT}`} />
        <script dangerouslySetInnerHTML={{ __html: TAG_SETUP }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
