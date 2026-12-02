// The tag given as a script element's inner HTML, with the project id from a prop.
import Script from "next/script";

export const SiteStats = ({ project }: { project?: string }) =>
  project ? (
    <Script
      id="site-stats"
      dangerouslySetInnerHTML={{
        __html: `(function (c, l, a, r, i, t, y) {
          c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
          t = l.createElement(r); t.async = 1; t.src = "https://www.clarity.ms/tag/" + i;
          y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
        })(window, document, "clarity", "script", "${project}");`,
      }}
    />
  ) : null;
