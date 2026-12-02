import { OpenPanelComponent } from "@openpanel/nextjs";
import { SignupBanner } from "../components/signup-banner";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent clientId="fixture-client" trackAttributes />
        <SignupBanner />
        {children}
      </body>
    </html>
  );
}
