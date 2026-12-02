import { LDProvider } from "launchdarkly-react-client-sdk";

const providerProps = { clientSideID: "0a1b2c3d4e5f60718293a4b5" };

export function FlagsRoot({ account, children }) {
  const context = { kind: "user", key: account.id, email: account.email }; // expect: ID-002 unresolved
  return (
    <LDProvider {...providerProps} context={context}>
      {children}
    </LDProvider>
  );
}
