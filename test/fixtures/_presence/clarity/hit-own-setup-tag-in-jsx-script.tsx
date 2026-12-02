// The tag written inside a script element rendered by a component.
export function SiteStats() {
  return (
    <script type="text/javascript">
      {`(function (c, l, a, r, i, t, y) {
        c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
        t = l.createElement(r); t.async = 1; t.src = "https://www.clarity.ms/tag/" + i;
        y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
      })(window, document, "clarity", "script", "w7p3k9d2mx");`}
    </script>
  );
}
