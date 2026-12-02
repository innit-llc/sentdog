import { Head, Html, Main, NextScript } from "next/document";
import { Banner } from "../lib/banner";

const banner = new Banner();

export default function SiteDocument() {
  return (
    <Html lang="en" data-banner={banner ? "on" : "off"}>
      <Head>
        <script async src="https://visits.example.org/matomo.js" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
