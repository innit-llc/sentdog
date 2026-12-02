import { cookies } from "next/headers";
import { SiteAnalytics } from "../components/site-analytics";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const agreed = (await cookies()).get("analytics-consent")?.value === "yes";
  return (
    <html lang="en">
      <body>
        {children}
        {agreed ? <SiteAnalytics /> : null}
      </body>
    </html>
  );
}
