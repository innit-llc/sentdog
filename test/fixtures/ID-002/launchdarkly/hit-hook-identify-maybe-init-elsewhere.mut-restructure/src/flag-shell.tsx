import { useLDClient, withLDProvider } from "launchdarkly-react-client-sdk";

function Shell({ account }) {
  const client = useLDClient();
  const context = { kind: "user", key: account.id, email: account.email }; // expect: ID-002 unresolved
  client.identify(context);
  return null;
}

const provide = withLDProvider({ clientSideID: "fixture-client-id" });
export const FlagShell = provide(Shell);
