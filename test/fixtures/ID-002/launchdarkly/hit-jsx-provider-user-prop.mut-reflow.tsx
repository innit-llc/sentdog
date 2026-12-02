import { LDProvider } from "launchdarkly-react-client-sdk";

export const Root = ({ account, children }) => (
  <LDProvider
    clientSideID="0a1b2c3d4e5f60718293a4b5"
    user={{
      key: account.id,
      name: account.fullName, // expect: ID-002 unresolved
    }}
  >
    {children}
  </LDProvider>
);
