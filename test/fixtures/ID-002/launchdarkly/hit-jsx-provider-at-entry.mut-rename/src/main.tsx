import { createRoot } from "react-dom/client";
import { LDProvider as FlagScope } from "launchdarkly-react-client-sdk";
import { Shell } from "./shell";

const member = currentMember();
createRoot(document.getElementById("root")).render(
  <FlagScope clientSideID="0a1b2c3d4e5f60718293a4b5" context={{ kind: "user", key: member.id, email: member.email }}> {/* expect: ID-002 code */}
    <Shell />
  </FlagScope>,
);
