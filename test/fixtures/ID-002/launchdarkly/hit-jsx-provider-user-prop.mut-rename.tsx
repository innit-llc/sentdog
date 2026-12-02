import { LDProvider as Flags } from "launchdarkly-react-client-sdk";

export const Root = ({ person, children }) => (
  <Flags clientSideID="0a1b2c3d4e5f60718293a4b5" user={{ key: person.id, name: person.fullName }}> {/* expect: ID-002 unresolved */}
    {children}
  </Flags>
);
