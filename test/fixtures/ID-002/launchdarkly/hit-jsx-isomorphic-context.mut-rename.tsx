import { LDIsomorphicClientProvider as FlagsBoundary } from "@launchdarkly/react-sdk";

export default function Wrap({ viewer, children }) {
  return (
    <FlagsBoundary clientSideId="0a1b2c3d4e5f60718293a4b5" context={{ kind: "user", key: viewer.userId, email: viewer.email }}> {/* expect: ID-002 unresolved */}
      {children}
    </FlagsBoundary>
  );
}
