// A plain class (no component base): constructing it never runs its render method.
export class Banner {
  render() {
    return <script dangerouslySetInnerHTML={{ __html: `var _paq = window._paq = window._paq || []; _paq.push(["trackPageView"]); _paq.push(["setTrackerUrl", "https://visits.example.org/matomo.php"]); _paq.push(["setSiteId", "4"]);` }} />;
  }
}
