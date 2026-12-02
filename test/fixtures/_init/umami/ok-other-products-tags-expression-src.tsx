import Script from "next/script";

type Props = { statsUrl: string; helpUrl: string; loaderUrl: string; siteId: string; domain: string };

export function Widgets({ statsUrl, helpUrl, loaderUrl, siteId, domain }: Props) {
  return (
    <>
      {/* A site analytics tag that carries the same attribute and a data-domain setting. */}
      <Script src={statsUrl} data-website-id={siteId} data-domain={domain} />
      {/* A help widget that carries the same attribute and a project name. */}
      <Script src={helpUrl} data-website-id={siteId} data-project-name="Help" async />
      {/* Sources written as expressions, with no attribute a tracker is known by. */}
      <Script src={loaderUrl} data-site-id={siteId} />
      <script src={loaderUrl} async />
    </>
  );
}
