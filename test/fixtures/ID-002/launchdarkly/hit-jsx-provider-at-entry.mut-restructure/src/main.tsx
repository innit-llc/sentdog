import { createRoot } from "react-dom/client";
import { LDProvider } from "launchdarkly-react-client-sdk";
import { App } from "./app";

const account = readAccount();
const flagSettings = { clientSideID: "0a1b2c3d4e5f60718293a4b5" };
const context = { kind: "user", key: account.id, email: account.email }; // expect: ID-002 code
const tree = (
  <LDProvider {...flagSettings} context={context}>
    <App />
  </LDProvider>
);
createRoot(document.getElementById("root")).render(tree);
