import BaseDocument, { Head as DocHead, Html as Page, Main as Body, NextScript as Scripts } from "next/document";

class ShopShell extends BaseDocument {
  render() {
    return (
      <Page lang="en">
        <DocHead>
          <script dangerouslySetInnerHTML={{ __html: `var queue = window._paq = window._paq || []; queue.push(["trackPageView"]); queue.push(["setTrackerUrl", "https://visits.example.org/matomo.php"]); queue.push(["setSiteId", "4"]);` }} /> {/* expect: CN-001 vendor-default */}
          <script async src="https://visits.example.org/matomo.js" />
        </DocHead>
        <body>
          <Body />
          <Scripts />
        </body>
      </Page>
    );
  }
}

export default ShopShell;
