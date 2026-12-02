import { LDIsomorphicClientProvider } from "@launchdarkly/react-sdk";

export default function Providers({ session, children }) {
  const context = { kind: "user", key: session.userId, email: session.email }; // expect: ID-002 unresolved
  const props = { clientSideId: "0a1b2c3d4e5f60718293a4b5", context };
  return <LDIsomorphicClientProvider {...props}>{children}</LDIsomorphicClientProvider>;
}
