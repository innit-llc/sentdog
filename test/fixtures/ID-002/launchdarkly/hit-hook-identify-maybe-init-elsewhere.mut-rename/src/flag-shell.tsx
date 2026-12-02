import { useLDClient, withLDProvider } from "launchdarkly-react-client-sdk";

function Gate({ member }) {
  const ld = useLDClient();
  ld.identify({ kind: "user", key: member.uid, email: member.mail }); // expect: ID-002 unresolved
  return null;
}

export const BetaGate = withLDProvider({ clientSideID: "fixture-client-id" })(Gate);
