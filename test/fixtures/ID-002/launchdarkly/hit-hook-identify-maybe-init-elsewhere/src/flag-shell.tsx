import { useLDClient, withLDProvider } from "launchdarkly-react-client-sdk";

function Shell({ account }) {
  const client = useLDClient();
  client.identify({ kind: "user", key: account.id, email: account.email }); // expect: ID-002 unresolved
  return null;
}

export const FlagShell = withLDProvider({ clientSideID: "fixture-client-id" })(Shell);
