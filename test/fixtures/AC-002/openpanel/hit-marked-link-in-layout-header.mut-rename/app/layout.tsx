import { OpenPanelComponent } from "@openpanel/nextjs";
import { TopBar } from "../components/top-bar";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent clientId="other-client" trackAttributes />
        <TopBar />
        {children}
      </body>
    </html>
  );
}
