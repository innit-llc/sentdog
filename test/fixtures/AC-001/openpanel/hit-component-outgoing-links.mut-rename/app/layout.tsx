import { OpenPanelComponent } from "@openpanel/nextjs";
export default function AppShell({ children }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent clientId="fixture-dashboard" trackOutgoingLinks={true} /> {/* expect: AC-001 code */}
        {children}
      </body>
    </html>
  );
}
