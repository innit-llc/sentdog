import { OpenPanelComponent as Analytics } from "@openpanel/nextjs";
import { TrialPromo } from "../components/trial-promo";

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Analytics clientId="fixture-client" trackAttributes />
        <TrialPromo />
        {children}
      </body>
    </html>
  );
}
