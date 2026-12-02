import { Component } from "react";

export class Visits extends Component {
  render() {
    return <script dangerouslySetInnerHTML={{ __html: `var _paq = window._paq = window._paq || []; _paq.push(["trackPageView"]); _paq.push(["setTrackerUrl", "https://visits.example.org/matomo.php"]); _paq.push(["setSiteId", "4"]);` }} />; // expect: CN-001 vendor-default
  }
}
