import { VisitStats } from "../components/visit-stats";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <VisitStats />
      </body>
    </html>
  );
}
