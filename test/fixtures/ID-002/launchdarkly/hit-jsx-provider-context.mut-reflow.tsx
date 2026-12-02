import { LDProvider } from "launchdarkly-react-client-sdk";

export function FlagsRoot({ account, children }) {
  return (
    <LDProvider
      clientSideID="0a1b2c3d4e5f60718293a4b5"
      context={{
        kind: "user",
        key: account.id,
        email: account.email, // expect: ID-002 unresolved
      }}
    >
      {children}
    </LDProvider>
  );
}
