import * as React from "react";
import Document, { Head, Html, Main, NextScript } from "next/document";
import { Visits } from "../components/visits";

export default class SiteDocument extends Document {
  render(): React.ReactElement {
    return (
      <Html lang="en">
        <Head>
          <script async src="https://visits.example.org/matomo.js" />
          <Visits />
        </Head>
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}
