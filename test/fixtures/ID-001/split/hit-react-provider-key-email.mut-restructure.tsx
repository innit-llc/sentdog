import { SplitFactoryProvider } from "@splitsoftware/splitio-react";

export function Flags({ account, children }) {
  const config = { core: { authorizationKey: "fixture-browser-key", key: account.email } }; // expect: ID-001 unresolved
  return <SplitFactoryProvider config={config}>{children}</SplitFactoryProvider>;
}
