import { GoogleAnalytics } from "@next/third-parties/google";

export function SiteAnalytics() {
  return <GoogleAnalytics gaId="G-FIXTURE01" />; {/* expect: CN-001 vendor-default */}
}
