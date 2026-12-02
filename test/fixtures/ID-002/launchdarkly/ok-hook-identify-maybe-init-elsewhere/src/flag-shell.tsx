import { useLDClient, withLDProvider } from "launchdarkly-react-client-sdk";

function Shell({ account }) {
  const client = useLDClient();
  client.identify({ kind: "user", key: account.id, plan: account.plan });
  return null;
}

export const FlagShell = withLDProvider({ clientSideID: "fixture-client-id" })(Shell);
