import Document, { Head, Html, Main, NextScript } from "next/document";

export default class SiteDocument extends Document {
  render() {
    return (
      <Html lang="en">
        <Head>
          <script dangerouslySetInnerHTML={{ __html: `var _paq = window._paq = window._paq || []; _paq.push(["trackPageView"]); _paq.push(["setTrackerUrl", "https://visits.example.org/matomo.php"]); _paq.push(["setSiteId", "4"]);` }} /> {/* expect: CN-001 vendor-default */}
          <script async src="https://visits.example.org/matomo.js" />
        </Head>
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}
