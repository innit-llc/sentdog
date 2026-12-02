import { IntercomProvider } from "react-use-intercom";

export function Shell({ children }: { children: React.ReactNode }) {
  return <IntercomProvider appId="q8x2k4m1">{children}</IntercomProvider>; // expect-init: intercom intercom-react-use
}
