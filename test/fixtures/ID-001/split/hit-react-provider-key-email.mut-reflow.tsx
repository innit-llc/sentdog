import { SplitFactoryProvider } from "@splitsoftware/splitio-react";

export function Flags({ account, children }) {
  return (
    <SplitFactoryProvider
      config={{
        core: {
          authorizationKey: "fixture-browser-key",
          key: account.email, // expect: ID-001 unresolved
        },
      }}
    >
      {children}
    </SplitFactoryProvider>
  );
}
